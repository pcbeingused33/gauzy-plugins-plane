/// <reference types="jest" />
jest.mock('uuid', () => ({
	v4: () => '00000000-0000-4000-8000-000000000000',
	validate: () => true
}));
jest.mock('../../config/credentials', () => ({
	...jest.requireActual('../../config/credentials'),
	currentEmployeeId: () => 'emp-a',
	currentTenantId: () => 'tenant-1',
	getCurrentOrganizationSlug: () => 'org-1',
	getCurrentTenantId: () => 'tenant-1'
}));

import 'reflect-metadata';
import {
	ActionTypeEnum,
	BaseEntityEnum,
	IActivityLog,
	IEmployee,
	IOrganizationProject,
	IResourceLink,
	ITask,
	ITaskLinkedIssue,
	TaskRelatedIssuesRelationEnum
} from '@ever-gauzy/plugin-integration-plane-models';
import { IssuesService } from './issues.service';

describe('IssuesService.findIssueActivity', () => {
	const employeeA: IEmployee = {
		id: 'emp-a',
		userId: 'user-a',
		fullName: 'Alice Author',
		user: {
			id: 'user-a',
			firstName: 'Alice',
			lastName: 'Author',
			email: 'alice@example.com'
		} as any
	} as IEmployee;

	const employeeB: IEmployee = {
		id: 'emp-b',
		userId: 'user-b',
		fullName: 'Bob Editor',
		user: {
			id: 'user-b',
			firstName: 'Bob',
			lastName: 'Editor',
			email: 'bob@example.com'
		} as any
	} as IEmployee;

	const project: IOrganizationProject = {
		id: 'project-1',
		name: 'Gauzy Plane',
		code: 'GZP',
		organization: { id: 'org-1', name: 'Ever Co' } as any,
		members: [
			{ employeeId: employeeA.id, employee: employeeA } as any,
			{ employeeId: employeeB.id, employee: employeeB } as any
		]
	} as IOrganizationProject;

	const task: ITask = {
		id: 'task-1',
		title: 'Fix history',
		number: 12,
		projectId: project.id,
		project,
		organizationSprint: { id: 'sprint-1', name: 'Sprint 1' } as any,
		taskSprintHistories: []
	} as ITask;

	const makeLog = (overrides: Record<string, any>): IActivityLog =>
		({
			entity: BaseEntityEnum.Task,
			entityId: task.id!,
			...overrides
		}) as unknown as IActivityLog;

	function createService(opts: {
		taskLogs?: IActivityLog[];
		links?: IResourceLink[];
		linkLogsById?: Record<string, IActivityLog[]>;
		relations?: ITaskLinkedIssue[];
		relationLogsById?: Record<string, IActivityLog[]>;
	}) {
		const service: any = Object.create(IssuesService.prototype);
		Object.defineProperty(service, 'logger', {
			value: { error: jest.fn(), warn: jest.fn() }
		});
		service.getExternalIssue = jest.fn(async () => task);
		service.findAllExternal = jest.fn(async () => ({ items: [] }));
		service._activityService = {
			findAll: jest.fn(async ({ entity, entityId }: any) => {
				if (entity === BaseEntityEnum.Task) {
					return opts.taskLogs ?? [];
				}
				if (entity === BaseEntityEnum.ResourceLink) {
					return opts.linkLogsById?.[entityId] ?? [];
				}
				if (entity === BaseEntityEnum.TaskLinkedIssue) {
					return opts.relationLogsById?.[entityId] ?? [];
				}
				return [];
			})
		};
		service._issueLinkService = {
			findAll: jest.fn(async () => opts.links ?? [])
		};
		service._issueRelationService = {
			findAllByIssueId: jest.fn(async () => opts.relations ?? [])
		};
		return service as IssuesService;
	}

	it('returns one activity per link log with historical URLs and per-log actors', async () => {
		const link: IResourceLink = {
			id: 'link-1',
			title: 'Docs',
			url: 'https://v2.example.com',
			entity: BaseEntityEnum.Task,
			entityId: task.id!
		};
		const service = createService({
			links: [link],
			linkLogsById: {
				'link-1': [
					makeLog({
						id: 'link-log-1',
						entity: BaseEntityEnum.ResourceLink,
						entityId: link.id!,
						action: ActionTypeEnum.Created,
						createdByUserId: employeeA.userId,
						previousValues: null,
						updatedValues: null,
						data: { title: 'Docs', url: 'https://v1.example.com' }
					}),
					makeLog({
						id: 'link-log-2',
						entity: BaseEntityEnum.ResourceLink,
						entityId: link.id!,
						action: ActionTypeEnum.Updated,
						createdByUserId: employeeB.userId,
						updatedFields: ['url'],
						previousValues: [{ url: 'https://v1.example.com' }],
						updatedValues: [{ url: 'https://v2.example.com' }],
						data: { title: 'Docs', url: 'https://v2.example.com' }
					})
				]
			}
		});

		const activities = await service.findIssueActivity(
			task.id!,
			project.id!
		);
		const linkActivities = activities.filter(
			(activity: any) => activity.field === 'link'
		);

		expect(linkActivities).toHaveLength(2);
		expect(
			linkActivities.map((activity: any) => ({
				verb: activity.verb,
				old_value: activity.old_value,
				new_value: activity.new_value,
				actor: activity.actor,
				actor_detail_id: activity.actor_detail?.id
			}))
		).toEqual([
			{
				verb: 'created',
				old_value: null,
				new_value: 'https://v1.example.com',
				actor: employeeA.id,
				actor_detail_id: employeeA.id
			},
			{
				verb: 'updated',
				old_value: 'https://v1.example.com',
				new_value: 'https://v2.example.com',
				actor: employeeB.id,
				actor_detail_id: employeeB.id
			}
		]);
	});

	it('returns one activity per relation log without duplicating entries or mixing actors', async () => {
		const relation: ITaskLinkedIssue = {
			id: 'rel-1',
			action: TaskRelatedIssuesRelationEnum.BLOCKS,
			taskFromId: 'task-2',
			taskToId: task.id!,
			taskFrom: { id: 'task-2', number: 99 } as ITask
		};
		const service = createService({
			relations: [relation],
			relationLogsById: {
				'rel-1': [
					makeLog({
						id: 'rel-log-1',
						entity: BaseEntityEnum.TaskLinkedIssue,
						entityId: relation.id!,
						action: ActionTypeEnum.Created,
						createdByUserId: employeeA.userId
					}),
					makeLog({
						id: 'rel-log-2',
						entity: BaseEntityEnum.TaskLinkedIssue,
						entityId: relation.id!,
						action: ActionTypeEnum.Deleted,
						createdByUserId: employeeB.userId
					})
				]
			}
		});

		const activities = await service.findIssueActivity(
			task.id!,
			project.id!
		);
		const relationActivities = activities.filter(
			(activity: any) => activity.field === 'blocking'
		);

		expect(relationActivities).toHaveLength(2);
		expect(
			relationActivities.map((activity: any) => ({
				id: activity.id,
				verb: activity.verb,
				old_value: activity.old_value,
				new_value: activity.new_value,
				actor: activity.actor,
				actor_detail_id: activity.actor_detail?.id
			}))
		).toEqual([
			{
				id: 'rel-log-1',
				verb: 'updated',
				old_value: '',
				new_value: 'GZP-99',
				actor: employeeA.id,
				actor_detail_id: employeeA.id
			},
			{
				id: 'rel-log-2',
				verb: 'deleted',
				old_value: 'GZP-99',
				new_value: '',
				actor: employeeB.id,
				actor_detail_id: employeeB.id
			}
		]);
	});

	it('handles multi-field task updates alongside Created (null) and SQLite fallback ({}) logs', async () => {
		const service = createService({
			taskLogs: [
				makeLog({
					id: 'task-log-created',
					action: ActionTypeEnum.Created,
					createdByUserId: employeeA.userId,
					updatedFields: null,
					previousValues: null,
					updatedValues: null
				}),
				makeLog({
					id: 'task-log-sqlite-fallback',
					action: ActionTypeEnum.Updated,
					createdByUserId: employeeA.userId,
					updatedFields: [],
					previousValues: {},
					updatedValues: {}
				}),
				makeLog({
					id: 'task-log-parent-non-array',
					action: ActionTypeEnum.Updated,
					createdByUserId: employeeA.userId,
					updatedFields: {},
					previousValues: {},
					updatedValues: {}
				}),
				makeLog({
					id: 'task-log-multi',
					action: ActionTypeEnum.Updated,
					createdByUserId: employeeB.userId,
					employeeId: employeeB.id,
					employee: employeeB,
					updatedFields: ['modules', 'priority'],
					previousValues: [{ modules: [] }, { priority: 'low' }],
					updatedValues: [
						{ modules: [{ id: 'mod-1', name: 'Core' }] },
						{ priority: 'urgent' }
					]
				})
			]
		});

		const activities = await service.findIssueActivity(
			task.id!,
			project.id!
		);
		const priorityActivities = activities.filter(
			(activity: any) => activity.field === 'priority'
		);

		expect(priorityActivities).toHaveLength(1);
		expect(priorityActivities[0]).toMatchObject({
			old_value: 'low',
			new_value: 'urgent',
			actor: employeeB.id
		});
	});

	it('returns [] when the issue has no task, link, or relation logs', async () => {
		const service = createService({
			taskLogs: [],
			links: [],
			relations: []
		});

		expect(await service.findIssueActivity(task.id!, project.id!)).toEqual(
			[]
		);
	});
});
