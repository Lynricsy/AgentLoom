import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { FieldError } from '../../common/types/problem-details.type';
import {
  formatPurgeBlockers,
  type PurgeBlocker,
} from '../../common/utils/resource-purge.util';
import { LEGACY_LLM_AGENT_MIGRATION_DETAIL } from './utils/legacy-llm-agent-node.utils';

interface WorkflowPublishAutonomyViolation {
  nodeId: string;
  nodeName: string;
  rawMode: string | null;
  canonicalMode: string;
  replacementMode: string;
  message: string;
}

interface WorkflowAgentBindingViolation {
  nodeId: string;
  nodeLabel: string;
}

export class WorkflowArchivedException extends DomainException {
  constructor(workflowId: string) {
    super({
      type: 'https://agentloom.dev/errors/workflow-archived',
      title: '工作流已归档',
      status: HttpStatus.CONFLICT,
      detail: `工作流 ${workflowId} 已归档，无法执行此操作`,
    });
  }
}

/** 彻底删除只对已归档的工作流开放：先归档、再删除，避免误删正在使用的工作流 */
export class WorkflowNotArchivedException extends DomainException {
  constructor(workflowId: string) {
    super({
      type: 'https://agentloom.dev/errors/workflow-not-archived',
      title: '工作流未归档',
      status: HttpStatus.CONFLICT,
      detail: `工作流 ${workflowId} 未归档，请先归档再彻底删除`,
    });
  }
}

export class WorkflowPurgeBlockedException extends DomainException {
  constructor(workflowName: string, blockers: PurgeBlocker[]) {
    super({
      type: 'https://agentloom.dev/errors/workflow-purge-blocked',
      title: '工作流仍在使用中',
      status: HttpStatus.CONFLICT,
      detail: `工作流「${workflowName}」仍被使用，无法彻底删除：${formatPurgeBlockers(blockers)}。请先移除引用、下架或结束运行后再试。`,
      extensions: { blockers },
    });
  }
}

export class WorkflowPublishValidationException extends DomainException {
  /**
   * @param reasons 字符串原因归到 `workflow` 字段；能定位到具体图元素的原因直接传 FieldError
   *   （如不兼容连线用 `edges.<edgeId>`）。
   */
  constructor(reasons: string | Array<string | FieldError>) {
    const errors = (Array.isArray(reasons) ? reasons : [reasons]).map(
      (reason): FieldError =>
        typeof reason === 'string'
          ? { field: 'workflow', message: reason }
          : reason,
    );

    super({
      type: 'https://agentloom.dev/errors/workflow-publish-validation',
      title: '工作流发布验证失败',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      detail: errors[0]?.message ?? '工作流发布校验失败',
      errors,
    });
  }
}

export class WorkflowPublishLegacyLlmAgentException extends DomainException {
  constructor(nodeIds: string[]) {
    // 专用错误让旧画布获得可执行的迁移指引，而不是被归一化后误报为普通绑定缺失。
    super({
      type: 'https://agentloom.dev/errors/workflow-publish-legacy-llm-agent',
      title: '工作流包含已废弃的 llm-agent 节点',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      detail: LEGACY_LLM_AGENT_MIGRATION_DETAIL,
      extensions: { nodeIds },
    });
  }
}

export class WorkflowImportValidationException extends DomainException {
  constructor(errors: FieldError[]) {
    // 文件内容与请求 DTO 都属于同一导入校验边界，统一 422 可避免客户端误判为路由请求错误。
    super({
      type: 'https://agentloom.dev/errors/workflow-import-validation',
      title: '工作流导入校验失败',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      detail: '导入的工作流文件无效，请修正后重试',
      errors,
    });
  }
}

export class WorkflowPublishAgentBindingException extends DomainException {
  constructor(violations: WorkflowAgentBindingViolation[]) {
    const nodeDetails = violations
      .map(
        ({ nodeId, nodeLabel }) =>
          `Agent 节点「${nodeLabel}」（${nodeId}）未绑定已发布的 Agent Definition`,
      )
      .join('；');
    const remediation =
      '请在画布上为该节点选择一个已发布的 Agent Definition 后再发布';

    super({
      type: 'https://agentloom.dev/errors/workflow-publish-agent-binding',
      title: '工作流 Agent 绑定校验失败',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      detail: `${nodeDetails}。${remediation}`,
      errors: violations.map(({ nodeId, nodeLabel }) => ({
        field: `nodes.${nodeId}.agentDefinitionId`,
        message: `Agent 节点「${nodeLabel}」（${nodeId}）未绑定已发布的 Agent Definition。${remediation}`,
      })),
      extensions: { violations },
    });
  }
}

export class WorkflowPublishAutonomyCapException extends DomainException {
  constructor(
    autonomyCap: string,
    violations: WorkflowPublishAutonomyViolation[],
  ) {
    super({
      type: 'https://agentloom.dev/errors/workflow-publish-autonomy-cap',
      title: '工作流自治上限校验失败',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      detail: violations[0]?.message ?? '工作流存在超出组织自治上限的节点配置',
      errors: violations.map((violation) => ({
        field: `nodes.${violation.nodeId}.autonomyMode`,
        message: `节点 ${violation.nodeName}（${violation.nodeId}）的自治模式 ${violation.rawMode ?? '未设置'} 超出组织上限 ${autonomyCap}，应降级为 ${violation.replacementMode}`,
      })),
      extensions: {
        autonomyCap,
        violations,
      },
    });
  }
}

export class InvalidStatusTransitionException extends DomainException {
  constructor(currentStatus: string, targetStatus: string) {
    super({
      type: 'https://agentloom.dev/errors/invalid-status-transition',
      title: '无效的状态转换',
      status: HttpStatus.CONFLICT,
      detail: `无法从 ${currentStatus} 转换为 ${targetStatus}`,
    });
  }
}

export class WorkflowNotFoundException extends DomainException {
  constructor(workflowId: string) {
    super({
      type: 'https://agentloom.dev/errors/workflow-not-found',
      title: '工作流不存在',
      status: HttpStatus.NOT_FOUND,
      detail: `工作流 ${workflowId} 不存在`,
    });
  }
}

export class WorkflowVersionNotFoundException extends DomainException {
  constructor(versionId: string) {
    super({
      type: 'https://agentloom.dev/errors/workflow-version-not-found',
      title: '工作流版本不存在',
      status: HttpStatus.NOT_FOUND,
      detail: `工作流版本 ${versionId} 不存在`,
    });
  }
}

export class WorkflowVersionConflictException extends DomainException {
  constructor(workflowId: string, currentVersion: number) {
    super({
      type: 'https://agentloom.dev/errors/version-conflict',
      title: '版本冲突',
      status: HttpStatus.CONFLICT,
      detail: `工作流 ${workflowId} 已被其他用户修改，请刷新后重试`,
      extensions: {
        currentVersion,
      },
      errors: [
        {
          field: 'version',
          message: `当前版本为 ${currentVersion}`,
        },
      ],
    });
  }
}
