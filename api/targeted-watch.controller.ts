import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessGuard,managesPortfolio,type Actor } from './projects';
import { TargetedWatch } from './targeted-watch';

type ActorRequest={actor:Actor};
const owner=(req:ActorRequest)=>{
  if(!managesPortfolio(req.actor))throw new ForbiddenException('Droit de gestion du portefeuille requis.');
};

@Controller('projects/:projectId/targeted-watches')
@UseGuards(AccessGuard)
export class TargetedWatchController {
  constructor(private readonly watches:TargetedWatch){}
  @Get() list(@Req() req:ActorRequest,@Param('projectId') id:string){owner(req);return this.watches.list(id);}
  @Post() add(@Req() req:ActorRequest,@Param('projectId') id:string,@Body() data:unknown){owner(req);return this.watches.add(id,data);}
  @Delete(':watchId') remove(@Req() req:ActorRequest,@Param('projectId') id:string,@Param('watchId') watchId:string){
    owner(req);return this.watches.remove(id,watchId);
  }
}

@Controller('report-schedules')
@UseGuards(AccessGuard)
export class ReportScheduleController {
  constructor(private readonly watches:TargetedWatch){}
  @Get() list(@Req() req:ActorRequest,@Query('page') page:unknown){owner(req);return this.watches.reports(page);}
  @Post() plan(@Req() req:ActorRequest,@Body() data:unknown){owner(req);return this.watches.plan(data);}
  @Patch(':id/stop') stop(@Req() req:ActorRequest,@Param('id') id:string){owner(req);return this.watches.stopReport(id);}
}
