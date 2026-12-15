import type * as schema from '../../../database/schema';
import {
  getRuntimeNodeData,
  readFirstString,
} from '../../execution/node-value.util';

/** 依赖 Agent 中无法随工作流迁移到其他租户的资源绑定（RFC problem 字段） */
export interface UnportableAgentBinding {
  type: string;
  title: string;
  detail: string;
}

export interface ImportedAgentPortabilitySource {
  name: string;
  sandboxConfig: schema.SandboxConfig | null;
  workspaceSnapshotId: string | null;
  snapshot: schema.AgentVersionSnapshot;
}

export interface ImportedSubAgentRef {
  agentDefinitionId: string;
  agentVersionId?: string;
}

const ERROR_TYPE_BASE = 'https://agentloom.dev/errors/workflow-import-agent';

/** 节点类型 → 指向租户私有资源的绑定字段；有值即无法迁移 */
const TENANT_BOUND_NODES: Record<
  string,
  { fields: string[]; slug: string; title: string; label: string }
> = {
  'knowledge-base': {
    fields: ['knowledgeBaseId', 'knowledge_base_id'],
    slug: 'knowledge',
    title: '工作流依赖 Agent 包含知识库绑定',
    label: '知识库节点',
  },
  memory: {
    fields: ['memoryInstanceId', 'memory_instance_id'],
    slug: 'memory',
    title: '工作流依赖 Agent 包含记忆绑定',
    label: '记忆节点',
  },
  'mcp-tool': {
    fields: ['mcpServerConfigId', 'mcp_server_config_id'],
    slug: 'mcp',
    title: '工作流依赖 Agent 包含 MCP 绑定',
    label: ' MCP 工具节点',
  },
  skill: {
    fields: ['skillId', 'skill_id'],
    slug: 'skill',
    title: '工作流依赖 Agent 包含 Skill 绑定',
    label: ' Skill 节点',
  },
};

function readNodeType(node: schema.ReactFlowNode): string {
  const data = getRuntimeNodeData(node.data);
  return readFirstString(data.nodeType, data.node_type, node.type) ?? '';
}

/**
 * 找出依赖 Agent 自身（不含子 Agent）第一个无法随工作流安装迁移的绑定。
 * 工作流安装与市场上架审核共用此判据：审核放行的条目必须能被其他组织安装。
 */
export function findUnportableAgentBinding(
  source: ImportedAgentPortabilitySource,
): UnportableAgentBinding | null {
  if (source.workspaceSnapshotId || source.snapshot.workspaceSnapshotId) {
    return {
      type: `${ERROR_TYPE_BASE}-workspace-unsupported`,
      title: '工作流依赖 Agent 包含工作区绑定',
      detail: `依赖 Agent「${source.name}」包含工作区快照绑定，当前无法随工作流安装自动迁移`,
    };
  }

  const sandboxConfig =
    source.sandboxConfig ?? source.snapshot.sandboxConfig ?? null;
  if (sandboxConfig?.restoreWorkspaceId || sandboxConfig?.persistentSandboxId) {
    return {
      type: `${ERROR_TYPE_BASE}-sandbox-binding-unsupported`,
      title: '工作流依赖 Agent 包含持久化沙箱绑定',
      detail: `依赖 Agent「${source.name}」包含工作区或持久化沙箱绑定，当前无法随工作流安装自动迁移`,
    };
  }

  for (const node of source.snapshot.nodes) {
    const binding = TENANT_BOUND_NODES[readNodeType(node)];
    if (!binding) {
      continue;
    }
    const data = getRuntimeNodeData(node.data);
    if (readFirstString(...binding.fields.map((field) => data[field]))) {
      return {
        type: `${ERROR_TYPE_BASE}-${binding.slug}-unsupported`,
        title: binding.title,
        detail: `依赖 Agent「${source.name}」包含${binding.label}，当前无法随工作流安装自动迁移`,
      };
    }
  }

  return null;
}

/** 依赖 Agent 画布中 sub-agent 节点引用的 Agent（安装时会被递归克隆） */
export function listSubAgentRefs(
  snapshot: schema.AgentVersionSnapshot,
): ImportedSubAgentRef[] {
  const refs: ImportedSubAgentRef[] = [];
  for (const node of snapshot.nodes) {
    if (readNodeType(node) !== 'sub-agent') {
      continue;
    }
    const data = getRuntimeNodeData(node.data);
    const agentDefinitionId = readFirstString(
      data.agentDefinitionId,
      data.agent_definition_id,
    );
    if (agentDefinitionId) {
      refs.push({
        agentDefinitionId,
        agentVersionId: readFirstString(
          data.agentVersionId,
          data.agent_version_id,
        ),
      });
    }
  }
  return refs;
}
