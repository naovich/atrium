import { Body, Controller, ForbiddenException, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { AccessGuard } from './projects';
import { Alerts } from './alerts';

@Controller('projects/:projectId/alerts')
@UseGuards(AccessGuard)
export class AlertsController{
  constructor(private readonly alerts:Alerts){}
  private owner(req:{actor:{kind:string}}){if(req.actor.kind!=='owner')throw new ForbiddenException('Préférences réservées au propriétaire.');}
  @Get() list(@Param('projectId') id:string){return this.alerts.list(id);}
  @Patch('settings') settings(@Param('projectId') id:string,@Body() data:unknown,@Req() req:{actor:{kind:string}}){
    this.owner(req);return this.alerts.settings(id,data);
  }
  @Patch(':alertId/read') mark(@Param('projectId') id:string,@Param('alertId') alertId:string,@Req() req:{actor:{kind:string}}){
    this.owner(req);return this.alerts.mark(id,alertId);
  }
}
