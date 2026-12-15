import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AgentDefinitionService } from './agent-definition.service';
import { AgentPurgeService } from './agent-purge.service';
import {
  CreateAgentDefinitionSchema,
  type CreateAgentDefinitionDto,
  UpdateAgentDefinitionSchema,
  type UpdateAgentDefinitionDto,
  SaveAgentCanvasSchema,
  type SaveAgentCanvasDto,
  CreateAgentVersionSchema,
  type CreateAgentVersionDto,
  PublishAgentSchema,
  type PublishAgentDto,
  ListAgentDefinitionsQuerySchema,
  type ListAgentDefinitionsQueryDto,
  ListAgentVersionsQuerySchema,
  type ListAgentVersionsQueryDto,
} from './dto';
import {
  AgentDefinitionDetailResponseSwaggerDto,
  AgentDefinitionDetailEnvelopeSwaggerSchema,
  AgentDefinitionListResponseSwaggerDto,
  AgentDefinitionListResponseSwaggerSchema,
} from './dto/agent-definition-response.dto';

@ApiTags('Agent Definitions')
@Controller('agent-definitions')
export class AgentDefinitionController {
  constructor(
    private readonly agentDefinitionService: AgentDefinitionService,
    private readonly agentPurgeService: AgentPurgeService,
  ) {}

  @Post()
  @RequirePermission('agent:edit')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '创建 Agent 定义' })
  @ApiResponse({ status: 201, description: 'Agent 定义创建成功' })
  async create(
    @Body(new ZodValidationPipe(CreateAgentDefinitionSchema))
    dto: CreateAgentDefinitionDto,
    @CurrentUser('sub') userId: string,
  ) {
    const data = await this.agentDefinitionService.create(dto, userId);
    return { data };
  }

  @Get()
  @RequirePermission('agent:read')
  @ApiOperation({ summary: '获取 Agent 定义列表' })
  @ApiResponse({
    status: 200,
    description: 'Agent 定义列表',
    type: AgentDefinitionListResponseSwaggerDto,
  })
  async findAll(
    @Query(new ZodValidationPipe(ListAgentDefinitionsQuerySchema))
    query: ListAgentDefinitionsQueryDto,
  ): Promise<z.infer<typeof AgentDefinitionListResponseSwaggerSchema>> {
    return this.agentDefinitionService.findAll(query);
  }

  @Get(':id')
  @RequirePermission('agent:read')
  @ApiOperation({ summary: '获取 Agent 定义详情' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({
    status: 200,
    description: 'Agent 定义详情',
    type: AgentDefinitionDetailResponseSwaggerDto,
  })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  async findById(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<z.infer<typeof AgentDefinitionDetailEnvelopeSwaggerSchema>> {
    const data = await this.agentDefinitionService.findDetailById(id);
    return { data };
  }

  @Put(':id')
  @RequirePermission('agent:edit')
  @ApiOperation({ summary: '更新 Agent 定义（含 OCC 版本校验）' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 200, description: 'Agent 定义更新成功' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 409, description: '版本冲突' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateAgentDefinitionSchema))
    dto: UpdateAgentDefinitionDto,
    @CurrentUser('sub') userId: string,
  ) {
    const data = await this.agentDefinitionService.update(id, dto, userId);
    return { data };
  }

  @Delete(':id')
  @RequirePermission('agent:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '归档 Agent 定义（软删除）' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 204, description: 'Agent 定义已归档' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  async archive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('sub') userId: string,
  ): Promise<void> {
    await this.agentDefinitionService.archive(id, userId);
  }

  @Delete(':id/permanent')
  @RequirePermission('agent:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '彻底删除已归档的 Agent（不可恢复）',
    description:
      '连同全部版本、对话记录、API Key、分享链接一并删除。仍被未归档的工作流 / Agent / 可复用块引用、绑定了生成应用，或还有运行中的沙箱 / 团队 / API 调用时返回 409，`blockers` 列出依赖。',
  })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 204, description: 'Agent 已彻底删除' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 409, description: 'Agent 未归档或仍在使用中' })
  async purge(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('sub') userId: string,
  ): Promise<void> {
    await this.agentPurgeService.purge(id, userId);
  }

  @Put(':id/canvas')
  @RequirePermission('agent:edit')
  @ApiOperation({ summary: '保存 Agent 画布（nodes/edges/viewport）' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 200, description: '画布保存成功' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 409, description: '版本冲突或已归档' })
  async saveCanvas(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SaveAgentCanvasSchema))
    dto: SaveAgentCanvasDto,
    @CurrentUser('sub') userId: string,
  ) {
    const data = await this.agentDefinitionService.saveCanvas(id, dto, userId);
    return { data };
  }

  @Post(':id/compile')
  @RequirePermission('agent:edit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '编译 Agent 画布为 AgentRuntimeConfig' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 200, description: '编译结果' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  async compileCanvas(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.agentDefinitionService.compileCanvas(id);
    return { data };
  }

  @Post(':id/versions')
  @RequirePermission('agent:manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '创建 Agent 版本快照' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 201, description: '版本创建成功' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 409, description: 'Agent 已归档' })
  async createVersion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreateAgentVersionSchema))
    dto: CreateAgentVersionDto,
    @CurrentUser('sub') userId: string,
  ) {
    const data = await this.agentDefinitionService.createVersion(
      id,
      dto,
      userId,
    );
    return { data };
  }

  @Get(':id/versions')
  @RequirePermission('agent:read')
  @ApiOperation({ summary: '获取 Agent 版本列表' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 200, description: 'Agent 版本列表' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 422, description: '分页参数非法' })
  async listVersions(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ListAgentVersionsQuerySchema))
    query: ListAgentVersionsQueryDto,
  ) {
    return this.agentDefinitionService.listVersions(
      id,
      query.page,
      query.pageSize,
    );
  }

  @Post(':id/versions/:versionId/rollback')
  @RequirePermission('agent:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '将 Agent 编辑草稿恢复到指定版本' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiParam({ name: 'versionId', description: 'Agent 版本 ID' })
  @ApiResponse({ status: 200, description: '草稿恢复成功' })
  @ApiResponse({ status: 404, description: 'Agent 或版本不存在' })
  @ApiResponse({ status: 409, description: 'Agent 已归档' })
  async rollback(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser('sub') userId: string,
  ) {
    // 回滚只恢复编辑草稿，独立路由可避免误用 publish 改变线上版本指针。
    const data = await this.agentDefinitionService.rollback(
      id,
      versionId,
      userId,
    );
    return { data };
  }

  @Post(':id/publish')
  @RequirePermission('agent:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '发布 Agent 定义' })
  @ApiParam({ name: 'id', description: 'Agent 定义 ID' })
  @ApiResponse({ status: 200, description: '发布成功' })
  @ApiResponse({ status: 404, description: 'Agent 不存在' })
  @ApiResponse({ status: 409, description: 'Agent 已归档' })
  @ApiResponse({ status: 422, description: '画布为空，无法发布' })
  async publish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(PublishAgentSchema))
    dto: PublishAgentDto,
    @CurrentUser('sub') userId: string,
  ) {
    const data = await this.agentDefinitionService.publish(id, dto, userId);
    return { data };
  }
}
