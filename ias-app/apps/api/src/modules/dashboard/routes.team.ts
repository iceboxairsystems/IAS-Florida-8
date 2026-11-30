/**
 * GET /api/v1/team/dashboard: the office view for the owner and dispatcher,
 * the technician view for technicians.
 */
import type { FastifyPluginAsync } from 'fastify';
import type { DashboardDto } from '@ias/shared';
import { requireStaff, staffOf } from '../../plugins/auth';
import { toOfficeDashboardDto, toTechnicianDashboardDto } from './dto';
import { getDashboard } from './service';

export const dashboardTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/dashboard', { preHandler: requireStaff() }, async (request) => {
    const staff = staffOf(request);
    const result = await getDashboard(db, { id: staff.id, role: staff.role, name: staff.name });
    const body: DashboardDto =
      result.kind === 'office'
        ? toOfficeDashboardDto(result.data)
        : toTechnicianDashboardDto(result.data);
    return body;
  });
};
