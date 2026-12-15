import { Injectable } from '@nestjs/common';
import {
  Document,
  MarkdownNodeParser,
  SentenceSplitter,
  SentenceWindowNodeParser,
  TextNode,
} from 'llamaindex';

import type { KnowledgeChunkingStrategy } from '../knowledge-base-config';
import type {
  ParsedDocument,
  ParsedSection,
} from '../interfaces/document-parser.interface';

interface KnowledgeSourceDocument {
  id: string;
  knowledgeBaseId: string;
  fileName: string;
  mimeType: string;
}

/**
 * llamaindex 句子分词器（@llamaindex/core node-parser 的 SentenceTokenizer）的占位符缺陷：
 * 先把缩写（`Ing.`、`Dr.`、`etc.` 等，大小写不敏感且不看词边界）换成 `{{ABBREV_n}}`，
 * 再把 URI 整体换成 `{{URI_n}}`，还原时按插入顺序只替换一遍——URI 内部的缩写占位符永远
 * 留在结果里（`agentloom.l{{ABBREV_0}}plus`）；原文里字面出现的 `{{ABBREV_0}}` 也会被
 * 误还原成缩写。0.6.23 仍未修复。
 *
 * 规避方式：交给分词器的是等长的「遮蔽文本」——URI/邮箱内的句子分隔符换成 `_`
 * （所有内置缩写都以 `.` 结尾，遮蔽后 URI 内不再命中缩写，且仍不会被断句），
 * 花括号换成圆括号（不再与占位符撞车）。分词结果是遮蔽文本的连续片段，按同一偏移
 * 从原文切回即得到原样文本。
 *
 * 分词器遇到 `.` 就断句、不要求其后有空白，`Node.js`、`package.json`、`10.34.6` 会被拆开，
 * 窗口再用空格拼回就成了 `Node. js`。紧跟字母/数字的 `.` 不是句末，同样遮蔽成 `_`。
 */
const URI_PATTERN =
  /(https?:\/\/\S+|www\.\S+|ftp:\/\/\S+|(mailto:)?[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|file:\/\/\S+)/gi;

const INTRA_WORD_DOT_PATTERN = /\.(?=[A-Za-z0-9_])/g;

const MARKDOWN_HEADING_LINE = /^#{1,6}\s/;

/** 切块来源：同一页内连续段落拼成的原文片段 */
interface SourceBlock {
  text: string;
  page: number | null;
  sections: Array<{
    index: number;
    paragraph: number;
    heading: string | null;
    /** 段落在原文中的绝对偏移 */
    absoluteOffset: number;
    /** 段落在 block 文本中的偏移 */
    blockOffset: number;
  }>;
}

function splitPreservingSource(
  text: string,
  split: (maskedText: string) => string[],
): string[] {
  const masked = text
    .replace(URI_PATTERN, (uri) => uri.replace(/[.?!…]/g, '_'))
    .replace(INTRA_WORD_DOT_PATTERN, '_')
    .replace(/[{}]/g, (brace) => (brace === '{' ? '(' : ')'));
  if (masked === text) {
    return split(text);
  }

  let cursor = 0;
  return split(masked).map((piece) => {
    const start = masked.indexOf(piece, cursor);
    if (start < 0) {
      throw new Error('句子切分结果不是原文的连续片段，无法还原遮蔽文本');
    }
    cursor = start;
    return text.slice(start, start + piece.length);
  });
}

class SourcePreservingSentenceSplitter extends SentenceSplitter {
  override _splitText(text: string, chunkSize: number): string[] {
    return splitPreservingSource(text, (masked) =>
      super._splitText(masked, chunkSize),
    );
  }
}

class SourcePreservingSentenceWindowNodeParser extends SentenceWindowNodeParser {
  constructor(
    params: ConstructorParameters<typeof SentenceWindowNodeParser>[0],
  ) {
    super(params);
    const tokenize = this.sentenceSplitter;
    this.sentenceSplitter = (text) => splitPreservingSource(text, tokenize);
  }
}

@Injectable()
export class KnowledgeNodeFactoryService {
  /**
   * 解析器按段落产出 section；切块策略必须作用在整页文本上，否则 chunkSize / overlap /
   * 句子窗口都跨不过段落，Markdown 标题行会单独成块（只有标题、没有正文，却最容易被检索命中）。
   * 因此先把同一页的连续段落合并为一个 block 再交给策略切分，切块后按偏移回查所属段落，
   * 保留 paragraph / heading 定位；只含标题行的块丢弃。
   */
  createNodes(
    sourceDocument: KnowledgeSourceDocument,
    parsedDocument: ParsedDocument,
    strategy: KnowledgeChunkingStrategy,
  ): TextNode[] {
    const blocks = this.groupSectionsIntoBlocks(parsedDocument);
    const blockById = new Map<string, SourceBlock>();
    const documents = blocks.map((block, index) => {
      const id = `${sourceDocument.id}:block:${index}`;
      blockById.set(id, block);
      return new Document({
        id_: id,
        text: block.text,
        metadata: this.compactMetadata({
          documentId: sourceDocument.id,
          knowledgeBaseId: sourceDocument.knowledgeBaseId,
          fileName: sourceDocument.fileName,
          mimeType: sourceDocument.mimeType,
          page: block.page ?? undefined,
        }),
      });
    });

    const parser = this.createParser(strategy);
    const nodes = parser.getNodesFromDocuments(documents);

    return nodes
      .filter((node) => !this.isHeadingOnly(node))
      .map((node) => {
        const block = node.sourceNode
          ? blockById.get(node.sourceNode.nodeId)
          : undefined;
        return this.decorateNode(node, block ?? blocks[0]);
      });
  }

  private groupSectionsIntoBlocks(
    parsedDocument: ParsedDocument,
  ): SourceBlock[] {
    const fullText =
      typeof parsedDocument.fullText === 'string'
        ? parsedDocument.fullText
        : undefined;
    const blocks: SourceBlock[] = [];
    let current: SourceBlock | undefined;
    let currentEnd = 0;

    parsedDocument.sections.forEach((section: ParsedSection, index) => {
      if (section.text.trim().length === 0) {
        return;
      }
      const page = section.location.page ?? null;
      const absoluteOffset = section.location.charOffset;
      if (!current || current.page !== page) {
        current = { text: '', page, sections: [] };
        blocks.push(current);
      } else {
        // 段落与原文偏移一致时用原文间隔拼接（偏移可精确回指）；否则以空行拼接
        const exact =
          fullText !== undefined &&
          absoluteOffset >= currentEnd &&
          fullText.slice(
            absoluteOffset,
            absoluteOffset + section.text.length,
          ) === section.text;
        current.text += exact
          ? fullText.slice(currentEnd, absoluteOffset)
          : '\n\n';
      }

      current.sections.push({
        index,
        paragraph: section.location.paragraph,
        heading: section.location.heading ?? null,
        absoluteOffset,
        blockOffset: current.text.length,
      });
      current.text += section.text;
      currentEnd = absoluteOffset + section.text.length;
    });

    return blocks;
  }

  /** 只有标题行：`# 标题` 原样，或 MarkdownNodeParser 去掉 `#` 后放进 `Header_N` 元数据的标题文本 */
  private isHeadingOnly(node: TextNode): boolean {
    const headings = Object.entries(node.metadata)
      .filter(([key]) => /^Header_\d+$/.test(key))
      .map(([, value]) => String(value).trim());
    const lines = node.text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return (
      lines.length > 0 &&
      lines.every(
        (line) => MARKDOWN_HEADING_LINE.test(line) || headings.includes(line),
      )
    );
  }

  private createParser(strategy: KnowledgeChunkingStrategy) {
    switch (strategy.type) {
      case 'sentence':
        return new SourcePreservingSentenceSplitter({
          chunkSize: strategy.chunkSize,
          chunkOverlap: strategy.chunkOverlap,
        });
      case 'sentence_window':
        return new SourcePreservingSentenceWindowNodeParser({
          windowSize: strategy.windowSize,
        });
      case 'markdown':
        return new MarkdownNodeParser();
    }
  }

  private decorateNode(node: TextNode, block: SourceBlock): TextNode {
    const blockOffset = node.startCharIdx ?? 0;
    // 块起点所在的段落：最后一个 blockOffset 不超过切块起点的段落
    const section =
      block.sections.findLast((s) => s.blockOffset <= blockOffset) ??
      block.sections[0];
    const metadata = this.compactMetadata({
      ...node.metadata,
      sourceSectionIndex: section.index,
      paragraph: section.paragraph,
      heading: section.heading ?? undefined,
      absoluteCharOffset:
        section.absoluteOffset + (blockOffset - section.blockOffset),
      absoluteCharLength:
        typeof node.startCharIdx === 'number' &&
        typeof node.endCharIdx === 'number'
          ? node.endCharIdx - node.startCharIdx
          : undefined,
    });

    return new TextNode({
      ...node.toJSON(),
      metadata,
    });
  }

  private compactMetadata(
    metadata: Record<string, unknown>,
  ): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(metadata).filter(([, value]) => value !== undefined),
    );
  }
}
