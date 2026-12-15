import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ResourceSourceModule } from '../resource-source/resource-source.module';
import { RuntimePluginModule } from '../runtime-plugin/runtime-plugin.module';
import { AgentDefinitionController } from './agent-definition.controller';
import { AgentDefinitionService } from './agent-definition.service';
import { AgentPurgeService } from './agent-purge.service';

@Module({
  imports: [ConfigModule, ResourceSourceModule, RuntimePluginModule],
  controllers: [AgentDefinitionController],
  providers: [AgentDefinitionService, AgentPurgeService],
  exports: [AgentDefinitionService],
})
export class AgentDefinitionModule {}
