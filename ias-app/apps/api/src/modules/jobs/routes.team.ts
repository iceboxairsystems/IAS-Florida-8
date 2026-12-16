/**
 * Team app routes for jobs (/api/v1/team).
 *
 * Office (owner, dispatcher): jobs.schedule / jobs.read_all.
 * Field work (anyone with jobs.work): technicians only reach jobs assigned to
 * them (404 otherwise); the office may act on any job.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  PHOTO_MAX_BYTES,
  PHOTO_MAX_FILES,
  addAssignmentSchema,
  assignmentParams,
  attachmentFileQuerySchema,
  calendarQuerySchema,
  cancelJobSchema,
  completeJobSchema,
  conflictCheckQuerySchema,
  createFindingSchema,
  createJobSchema,
  equipmentCreateSchema,
  equipmentUpdateSchema,
  findingParams,
  idParams,
  jobActionSchema,
  jobEquipmentTargetSchema,
  listJobsQuerySchema,
  myJobsQuerySchema,
  pauseJobSchema,
  photoUploadFieldsSchema,
  scheduleJobSchema,
  setLeadSchema,
  updateAttachmentSchema,
  updateFindingSchema,
  updateJobSchema,
  type CalendarDto,
  type ConflictCheckResultDto,
  type MyJobsDto,
  type ScheduleConflictErrorBody,
} from '@ias/shared';
import { AppError, badRequest } from '../../lib/errors';
import { InvalidImageError, processImage, type ProcessedImage } from '../../lib/images';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { requireStaff, staffOf } from '../../plugins/auth';
import { attachmentFileUrl } from '../files/service';
import {
  toAttachmentDto,
  toCompleteJobResultDto,
  toConflictDto,
  toFindingDto,
  toJobDto,
  toJobEquipmentDto,
  toJobEventDto,
  toScheduleResultDto,
} from './dto';
import {
  addJobPhotos,
  assertFieldWritable,
  createFinding,
  deleteAttachment,
  deleteFinding,
  getAttachmentForActor,
  listFindings,
  saveJobEquipment,
  sendAttachmentFile,
  updateAttachment,
  updateFinding,
  type JobEquipmentChange,
} from './field.service';
import {
  ScheduleConflictError,
  addTechnician,
  cancelJob,
  reopenJob,
  checkConflicts,
  completeJob,
  createJob,
  getCalendar,
  getJobDetail,
  getJobForActor,
  getMyJobs,
  getTimeline,
  listJobs,
  markEnRoute,
  pauseJob,
  removeTechnician,
  resumeJob,
  scheduleJob,
  setLead,
  startJob,
  updateJob,
  type Actor,
} from './service';

function actorOf(request: FastifyRequest): Actor {
  const staff = staffOf(request);
  return { id: staff.id, role: staff.role, name: staff.name };
}

/** Declared types the upload accepts before the bytes are checked (SVG is never accepted). */
function acceptableMimetype(mimetype: string): boolean {
  const type = mimetype.toLowerCase();
  if (type === 'image/svg+xml') return false;
  return type.startsWith('image/') || type === 'application/octet-stream';
}

/** Turns multipart and image errors into friendly API errors. */
function uploadError(error: unknown): unknown {
  if (error instanceof AppError) return error;
  if (error instanceof InvalidImageError)
    return badRequest(error.message, { photos: [error.message] });
  const code = (error as { code?: unknown } | null)?.code;
  switch (code) {
    case 'FST_REQ_FILE_TOO_LARGE':
      return new AppError(
        413,
        'bad_request',
        `Each photo must be ${PHOTO_MAX_BYTES / 1024 / 1024} MB or smaller`,
      );
    case 'FST_FILES_LIMIT':
      return new AppError(413, 'bad_request', `Upload up to ${PHOTO_MAX_FILES} photos at a time`);
    case 'FST_FIELDS_LIMIT':
    case 'FST_PARTS_LIMIT':
      return new AppError(413, 'bad_request', 'Too many form fields');
    case 'FST_INVALID_MULTIPART_CONTENT_TYPE':
      return badRequest('Send the photos as a multipart form');
    default:
      return error;
  }
}

export const jobsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db, storage } = app.deps;

  // Booking conflicts: 409 with the overlapping jobs so the app can warn and retry with force.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ScheduleConflictError) {
      const body: ScheduleConflictErrorBody = {
        error: {
          code: 'conflict',
          message: error.message,
          ...(error.fields ? { fields: error.fields } : {}),
          requestId: request.id,
        },
        conflicts: error.conflicts.map(toConflictDto),
      };
      return reply.status(409).send(body);
    }
    throw error;
  });

  // -------------------------------------------------------------------------
  // Office: jobs
  // -------------------------------------------------------------------------

  app.post('/jobs', { preHandler: requireStaff('jobs.schedule') }, async (request, reply) => {
    const input = parse(createJobSchema, request.body);
    const result = await createJob(db, actorOf(request), input);
    return reply.status(201).send(toScheduleResultDto(result));
  });

  app.get('/jobs', { preHandler: requireStaff('jobs.read_all') }, async (request) => {
    const query = parse(listJobsQuerySchema, request.query);
    return listJobs(db, query);
  });

  app.get('/jobs/:id', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    return getJobDetail(db, actorOf(request), id);
  });

  app.patch('/jobs/:id', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(updateJobSchema, request.body);
    const result = await updateJob(db, request, actorOf(request), id, input);
    return toJobDto(result.job, result.technicians);
  });

  app.post('/jobs/:id/schedule', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(scheduleJobSchema, request.body);
    return toScheduleResultDto(await scheduleJob(db, actorOf(request), id, input));
  });

  app.post('/jobs/:id/cancel', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(cancelJobSchema, request.body);
    const result = await cancelJob(db, request, actorOf(request), id, reason);
    return toJobDto(result.job, result.technicians);
  });

  /** Canceled by mistake, or the customer called back: back to scheduled/unscheduled, history kept. */
  app.post('/jobs/:id/reopen', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const result = await reopenJob(db, request, actorOf(request), id);
    return toJobDto(result.job, result.technicians);
  });

  app.get('/schedule/conflicts', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const query = parse(conflictCheckQuerySchema, request.query);
    const result = await checkConflicts(db, query);
    const body: ConflictCheckResultDto = {
      conflicts: result.conflicts.map(toConflictDto),
      warnings: result.warnings,
    };
    return body;
  });

  // -------------------------------------------------------------------------
  // Office: technicians on a job
  // -------------------------------------------------------------------------

  app.post(
    '/jobs/:id/assignments',
    { preHandler: requireStaff('jobs.schedule') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const input = parse(addAssignmentSchema, request.body);
      const result = await addTechnician(db, actorOf(request), id, input);
      return reply.status(201).send(toScheduleResultDto(result));
    },
  );

  app.delete(
    '/jobs/:id/assignments/:staffUserId',
    { preHandler: requireStaff('jobs.schedule') },
    async (request) => {
      const { id, staffUserId } = parse(assignmentParams, request.params);
      const result = await removeTechnician(db, actorOf(request), id, staffUserId);
      return toJobDto(result.job, result.technicians);
    },
  );

  app.post('/jobs/:id/lead', { preHandler: requireStaff('jobs.schedule') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { staffUserId } = parse(setLeadSchema, request.body);
    const result = await setLead(db, actorOf(request), id, staffUserId);
    return toJobDto(result.job, result.technicians);
  });

  // -------------------------------------------------------------------------
  // Schedule views
  // -------------------------------------------------------------------------

  app.get('/calendar', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const query = parse(calendarQuerySchema, request.query);
    const result = await getCalendar(db, actorOf(request), query);
    const body: CalendarDto = {
      from: new Date(query.from).toISOString(),
      to: new Date(query.to).toISOString(),
      jobs: result.jobs,
      technicians: result.technicians,
    };
    return body;
  });

  app.get('/my/jobs', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { date } = parse(myJobsQuerySchema, request.query);
    const body: MyJobsDto = await getMyJobs(db, actorOf(request), date);
    return body;
  });

  app.get('/jobs/:id/timeline', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const rows = await getTimeline(db, actorOf(request), id);
    return { items: rows.map((r) => toJobEventDto(r.event, r.staffName)) };
  });

  // -------------------------------------------------------------------------
  // Technician workflow
  // -------------------------------------------------------------------------

  app.post('/jobs/:id/en-route', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(jobActionSchema, request.body ?? {});
    const result = await markEnRoute(db, actorOf(request), id, input);
    return toJobDto(result.job, result.technicians);
  });

  app.post('/jobs/:id/start', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(jobActionSchema, request.body ?? {});
    const result = await startJob(db, actorOf(request), id, input);
    return toJobDto(result.job, result.technicians);
  });

  app.post('/jobs/:id/pause', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(pauseJobSchema, request.body ?? {});
    const result = await pauseJob(db, actorOf(request), id, input);
    return toJobDto(result.job, result.technicians);
  });

  app.post('/jobs/:id/resume', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(jobActionSchema, request.body ?? {});
    const result = await resumeJob(db, actorOf(request), id, input);
    return toJobDto(result.job, result.technicians);
  });

  app.post('/jobs/:id/complete', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(completeJobSchema, request.body);
    return toCompleteJobResultDto(await completeJob(db, actorOf(request), id, input));
  });

  // -------------------------------------------------------------------------
  // On-site equipment
  // -------------------------------------------------------------------------

  app.post(
    '/jobs/:id/equipment',
    { preHandler: requireStaff('jobs.work') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const { equipmentId } = parse(jobEquipmentTargetSchema, request.body);
      const change: JobEquipmentChange = equipmentId
        ? { equipmentId, values: parse(equipmentUpdateSchema, request.body) }
        : { values: parse(equipmentCreateSchema, request.body) };
      const { row, created } = await saveJobEquipment(db, actorOf(request), id, change);
      return reply.status(created ? 201 : 200).send(toJobEquipmentDto(row));
    },
  );

  // -------------------------------------------------------------------------
  // Findings
  // -------------------------------------------------------------------------

  app.get('/jobs/:id/findings', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const rows = await listFindings(db, actorOf(request), id);
    return { items: rows.map(toFindingDto) };
  });

  app.post(
    '/jobs/:id/findings',
    { preHandler: requireStaff('jobs.work') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const input = parse(createFindingSchema, request.body);
      const row = await createFinding(db, actorOf(request), id, input);
      return reply.status(201).send(toFindingDto(row));
    },
  );

  app.patch(
    '/jobs/:id/findings/:findingId',
    { preHandler: requireStaff('jobs.work') },
    async (request) => {
      const { id, findingId } = parse(findingParams, request.params);
      const input = parse(updateFindingSchema, request.body);
      return toFindingDto(await updateFinding(db, actorOf(request), id, findingId, input));
    },
  );

  app.delete(
    '/jobs/:id/findings/:findingId',
    { preHandler: requireStaff('jobs.work') },
    async (request, reply) => {
      const { id, findingId } = parse(findingParams, request.params);
      await deleteFinding(db, actorOf(request), id, findingId);
      return reply.status(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // Photos and files
  // -------------------------------------------------------------------------

  app.post(
    '/jobs/:id/photos',
    { preHandler: requireStaff('jobs.work'), config: routeRateLimit('photoUpload') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const actor = actorOf(request);
      if (!request.isMultipart()) throw badRequest('Send the photos as a multipart form');
      const job = await getJobForActor(db, id, actor);
      assertFieldWritable(job, actor);

      // Each file is verified and re-encoded as it arrives, so only the small
      // processed copies stay in memory.
      const images: ProcessedImage[] = [];
      const fields: Record<string, string> = {};
      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (!acceptableMimetype(part.mimetype)) {
              part.file.resume();
              throw badRequest('Only photos can be uploaded (JPEG, PNG, WebP or HEIC)', {
                photos: ['Only photos can be uploaded'],
              });
            }
            images.push(await processImage(await part.toBuffer()));
          } else if (typeof part.value === 'string') {
            fields[part.fieldname] = part.value;
          }
        }
      } catch (error) {
        throw uploadError(error);
      }
      if (!images.length)
        throw badRequest('Choose at least one photo', { photos: ['Choose at least one photo'] });
      const meta: z.output<typeof photoUploadFieldsSchema> = parse(photoUploadFieldsSchema, fields);
      const rows = await addJobPhotos({ db, storage }, actor, job, images, meta);
      return reply.status(201).send({ items: rows.map(toAttachmentDto) });
    },
  );

  app.get(
    '/attachments/:id/file',
    { preHandler: requireStaff('jobs.work') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const { size } = parse(attachmentFileQuerySchema, request.query);
      const row = await getAttachmentForActor(db, actorOf(request), id);
      return sendAttachmentFile(reply, storage, row, size);
    },
  );

  /** Short-lived link for <img> tags and the native apps (same access as /file). */
  app.get('/attachments/:id/url', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { size } = parse(attachmentFileQuerySchema, request.query);
    const row = await getAttachmentForActor(db, actorOf(request), id);
    return attachmentFileUrl(app.deps, request, row, size);
  });

  app.patch('/attachments/:id', { preHandler: requireStaff('jobs.work') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(updateAttachmentSchema, request.body);
    return toAttachmentDto(await updateAttachment(db, actorOf(request), id, input));
  });

  app.delete(
    '/attachments/:id',
    { preHandler: requireStaff('jobs.work') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      await deleteAttachment({ db, storage, log: request.log }, request, actorOf(request), id);
      return reply.status(204).send();
    },
  );
};
