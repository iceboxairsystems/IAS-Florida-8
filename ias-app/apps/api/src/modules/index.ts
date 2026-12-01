import type { ApiModule } from './types';
import { authModule } from './auth';
import { teamModule } from './team';
import { customersModule } from './customers';
import { requestsModule } from './requests';
import { jobsModule } from './jobs';
import { dashboardModule } from './dashboard';
import { pricebookModule } from './pricebook';
import { estimatesModule } from './estimates';
import { invoicesModule } from './invoices';
import { reportsModule } from './reports';
import { paymentsModule } from './payments';
import { membershipsModule } from './memberships';
import { notificationsModule } from './notifications';
import { settingsModule } from './settings';
import { systemModule } from './system';
import { filesModule } from './files';

export const modules: ApiModule[] = [
  authModule,
  teamModule,
  customersModule,
  requestsModule,
  jobsModule,
  dashboardModule,
  pricebookModule,
  estimatesModule,
  invoicesModule,
  reportsModule,
  paymentsModule,
  membershipsModule,
  notificationsModule,
  settingsModule,
  systemModule,
  filesModule,
];
