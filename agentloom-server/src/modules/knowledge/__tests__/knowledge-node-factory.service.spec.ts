import { describe, expect, it } from 'vitest';

import type { KnowledgeChunkingStrategy } from '../knowledge-base-config';
import type { ParsedDocument } from '../interfaces/document-parser.interface';
import { KnowledgeNodeFactoryService } from '../services/knowledge-node-factory.service';
import { MarkdownParser } from '../parsers/markdown.parser';

const SOURCE_DOCUMENT = {
  id: 'doc-1',
  knowledgeBaseId: 'kb-1',
  fileName: 'readme.md',
  mimeType: 'text/markdown',
};

// 缩写（Ing. / Dr. / etc.）出现在 URL、邮箱内部时，llamaindex 句子分词器会留下 {{ABBREV_n}} 占位符
const TEXT = [
  'Production lives at https://agentloom.ling.plus/ and is public.',
  'Docs are at https://agentloom.ling.plus/documentation/?tab=guide! Read them.',
  'Mail support@ling.plus or ask Dr. Smith for help, etc. are fine.',
  'See www.dr.example.com/etc.html for more.',
].join(' ');

function parsedDocument(text: string): ParsedDocument {
  return {
    sections: [
      {
        text,
        location: { paragraph: 0, charOffset: 0 },
      },
    ],
  } as unknown as ParsedDocument;
}

const STRATEGIES: KnowledgeChunkingStrategy[] = [
  { type: 'sentence', chunkSize: 48, chunkOverlap: 0 },
  { type: 'sentence_window', windowSize: 1 },
] as KnowledgeChunkingStrategy[];

describe('KnowledgeNodeFactoryService', () => {
  const factory = new KnowledgeNodeFactoryService();

  it.each(STRATEGIES)(
    '$type 切块不会把 URL / 邮箱里的缩写写成占位符',
    (strategy) => {
      const nodes = factory.createNodes(
        SOURCE_DOCUMENT,
        parsedDocument(TEXT),
        strategy,
      );

      expect(nodes.length).toBeGreaterThan(1);
      const joined = nodes.map((node) => node.text).join('\n');
      expect(joined).not.toMatch(/\{\{[A-Z]+_\d+\}\}/);
      expect(joined).toContain('https://agentloom.ling.plus/');
      expect(joined).toContain('https://agentloom.ling.plus/documentation/');
      expect(joined).toContain('support@ling.plus');
      expect(joined).toContain('www.dr.example.com/etc.html');

      for (const node of nodes) {
        // 切块文本必须是原文的连续片段，偏移量才能回指原文
        const offset = node.metadata.absoluteCharOffset as number;
        expect(typeof offset).toBe('number');
        expect(TEXT.slice(offset, offset + node.text.length)).toBe(node.text);
        for (const value of Object.values(node.metadata)) {
          if (typeof value === 'string') {
            expect(value).not.toMatch(/\{\{[A-Z]+_\d+\}\}/);
          }
        }
      }
    },
  );

  it('原文里字面出现的占位符样式文本保持原样', () => {
    const text =
      'Template {{ABBREV_0}} stays as is. Second https://agentloom.ling.plus/ ends.';
    const nodes = factory.createNodes(SOURCE_DOCUMENT, parsedDocument(text), {
      type: 'sentence_window',
      windowSize: 1,
    } as KnowledgeChunkingStrategy);

    const joined = nodes.map((node) => node.text).join(' ');
    expect(joined).toContain('Template {{ABBREV_0}} stays as is.');
    expect(joined).toContain('https://agentloom.ling.plus/');
  });

  it.each(STRATEGIES)(
    '$type 切块不在词内点号处断句（Node.js / package.json / 版本号）',
    (strategy) => {
      const text =
        '需要 Node.js 22 与 pnpm 10.34.6（根 `package.json` 的 packageManager）。' +
        'Run it with node.exe or use .js files, e.g. index.ts. Next sentence starts here.';
      const nodes = factory.createNodes(
        SOURCE_DOCUMENT,
        parsedDocument(text),
        strategy,
      );

      const contents = nodes.map((node) => node.text);
      const windows = nodes.map((node) =>
        String(node.metadata.window ?? node.text),
      );
      for (const value of [...contents, ...windows]) {
        expect(value).not.toMatch(/Node\. js|10\.34\. 6|package\. json/);
      }
      const joined = contents.join('\n');
      for (const word of [
        'Node.js',
        '10.34.6',
        'package.json',
        'node.exe',
        '.js files',
        'index.ts',
      ]) {
        expect(joined).toContain(word);
      }
      for (const node of nodes) {
        const offset = node.metadata.absoluteCharOffset as number;
        expect(text.slice(offset, offset + node.text.length)).toBe(node.text);
      }
      if (strategy.type === 'sentence_window') {
        // 句末的「. 」仍然断句
        expect(contents).toContain('Next sentence starts here.');
      }
    },
  );

  describe('按段落解析的文档', () => {
    const MARKDOWN = [
      '# 退款与售后政策',
      '',
      '## 退款规则',
      '',
      '1. 首次购买 7 天内可全额退款。',
      '2. 年付超过 7 天按剩余整月数的 80% 退还。',
      '',
      '## 发票',
      '',
      '支持增值税普通发票与专用发票。',
      '',
    ].join('\n');

    async function parse() {
      return new MarkdownParser().parse(Buffer.from(MARKDOWN), 'refund.md');
    }

    it.each([
      { type: 'markdown' },
      { type: 'sentence', chunkSize: 512, chunkOverlap: 0 },
      { type: 'sentence_window', windowSize: 2 },
    ] as KnowledgeChunkingStrategy[])(
      '$type 不产出只有标题的切块，偏移与段落定位回指原文',
      async (strategy) => {
        const parsed = await parse();
        const nodes = factory.createNodes(SOURCE_DOCUMENT, parsed, strategy);

        expect(nodes.length).toBeGreaterThan(0);
        for (const node of nodes) {
          expect(node.text.trim()).not.toBe('退款与售后政策');
          expect(
            node.text.split('\n').every((line) => /^#{1,6}\s/.test(line)),
          ).toBe(false);
          const offset = node.metadata.absoluteCharOffset as number;
          expect(MARKDOWN.slice(offset, offset + node.text.length)).toBe(
            node.text,
          );
        }
        if (strategy.type !== 'sentence') {
          // sentence 策略整篇一块，heading 取块起点所在段落；其余策略按块定位到所属标题
          const refundNode = nodes.find((node) => node.text.includes('80%'));
          expect(refundNode?.metadata.heading).toBe('退款规则');
        }
      },
    );

    it('sentence 策略的切块跨段落累积到 chunkSize，而不是一段一块', async () => {
      const parsed = await parse();
      const nodes = factory.createNodes(SOURCE_DOCUMENT, parsed, {
        type: 'sentence',
        chunkSize: 512,
        chunkOverlap: 0,
      } as KnowledgeChunkingStrategy);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].text).toContain('## 退款规则');
      expect(nodes[0].text).toContain('支持增值税普通发票');
    });

    it('markdown 策略按标题切分且标题与正文同块', async () => {
      const parsed = await parse();
      const nodes = factory.createNodes(SOURCE_DOCUMENT, parsed, {
        type: 'markdown',
      } as KnowledgeChunkingStrategy);

      expect(nodes.map((node) => node.metadata.heading)).toEqual([
        '退款规则',
        '发票',
      ]);
      const invoice = nodes[1];
      expect(invoice.text).toContain('支持增值税普通发票与专用发票。');
      expect(invoice.metadata.paragraph).toBe(
        parsed.sections.findIndex((s) => s.text === '## 发票'),
      );
    });

    it('PDF 不同页的段落不合并', () => {
      const parsed = {
        fullText: '第一页内容。\n\n第二页内容。',
        sections: [
          {
            text: '第一页内容。',
            location: { page: 1, paragraph: 0, heading: null, charOffset: 0 },
          },
          {
            text: '第二页内容。',
            location: { page: 2, paragraph: 0, heading: null, charOffset: 8 },
          },
        ],
        metadata: { totalPages: 2, totalCharacters: 14 },
      } as ParsedDocument;

      const nodes = factory.createNodes(SOURCE_DOCUMENT, parsed, {
        type: 'sentence',
        chunkSize: 512,
        chunkOverlap: 0,
      } as KnowledgeChunkingStrategy);

      expect(nodes.map((node) => [node.text, node.metadata.page])).toEqual([
        ['第一页内容。', 1],
        ['第二页内容。', 2],
      ]);
      expect(nodes[1].metadata.absoluteCharOffset).toBe(8);
    });
  });
});
