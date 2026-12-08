import { Body, Controller, ForbiddenException, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { AccessGuard,managesPortfolio,type Actor } from './projects';
import { Alerts } from './alerts';

@Controller('projects/:projectId/alerts')
@UseGuards(AccessGuard)
export class AlertsController{
  constructor(private readonly alerts:Alerts){}
  private owner(req:{actor:Actor}){if(!managesPortfolio(req.actor))throw new ForbiddenException('Droit de gestion du portefeuille requis.');}
  @Get() list(@Param('projectId') id:string){return this.alerts.list(id);}
  @Patch('settings') settings(@Param('projectId') id:string,@Body() data:unknown,@Req() req:{actor:Actor}){
    this.owner(req);return this.alerts.settings(id,data);
  }
  @Patch(':alertId/read') mark(@Param('projectId') id:string,@Param('alertId') alertId:string,@Req() req:{actor:Actor}){
    this.owner(req);return this.alerts.mark(id,alertId);
  }
}
