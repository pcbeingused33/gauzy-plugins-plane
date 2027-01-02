/// <reference types="jest" />
jest.mock('uuid', () => ({
	v4: () => '00000000-0000-4000-8000-000000000000',
	validate: () => true
}));
jest.mock('../../credentials', () => ({
	...jest.requireActual('../../credentials'),
	currentEmployeeId: () => 'employee-1',
	currentTenantId: () => 'tenant-1',
	getCurrentOrganizationSlug: () => 'org-1',
	getCurrentTenantId: () => 'tenant-1'
}));

import {
	ActionTypeEnum,
	BaseEntityEnum,
	IActivityLog,
	IEmployee,
	IIssue,
	IOrganizationProject,
	IOrganizationSprint,
	IResourceLink,
	IWorkspaceInfo
} from '@ever-gauzy/plugin-integration-plane-models';
import {
	issueActivityLogTransformer,
	issueLinksActivities
} from './activity.serializer';

describe('activity.serializer', () => {
	const employee: IEmployee = {
		id: 'employee-1',
		userId: 'user-1',
		fullName: 'Alice Example',
		user: {
			id: 'user-1',
			firstName: 'Alice',
			lastName: 'Example',
			email: 'alice@example.com',
			imageUrl: 'https://cdn.example.com/alice.png'
		} as any
	} as IEmployee;

	const issue: IIssue = {
		id: 'issue-1',
		name: 'Fix activity history',
		project_id: 'project-1',
		sequence_id: 42
	} as IIssue;

	const project: IOrganizationProject = {
		id: 'project-1',
		name: 'Gauzy Plane',
		code: 'GZP',
		members: []
	} as IOrganizationProject;

	const workspaceDetail: IWorkspaceInfo = {
		id: 'org-1',
		name: 'Ever Co',
		slug: 'org-1'
	} as IWorkspaceInfo;

	const sprint: IOrganizationSprint = {
		id: 'sprint-2',
		name: 'Sprint 2'
	} as IOrganizationSprint;

	const makeLog = (overrides: Record<string, any>): IActivityLog =>
		({
			entity: BaseEntityEnum.Task,
			entityId: issue.id!,
			employeeId: employee.id,
			employee,
			...overrides
		}) as unknown as IActivityLog;

	describe('issueLinksActivities', () => {
		const link: IResourceLink = {
			id: 'link-1',
			title: 'API Docs v3',
			url: 'https://v3.example.com',
			entity: BaseEntityEnum.Task,
			entityId: 'issue-1'
		};

		it('serializes created and multiple updated logs with historical URLs without indexing by log position', () => {
			const logs: IActivityLog[] = [
				makeLog({
					id: 'log-1',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Created,
					updatedFields: null,
					previousValues: null,
					updatedValues: null,
					data: {
						id: 'link-1',
						title: 'API Docs',
						url: 'https://v1.example.com'
					}
				}),
				makeLog({
					id: 'log-2',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Updated,
					updatedFields: ['url'],
					previousValues: [{ url: 'https://v1.example.com' }],
					updatedValues: [{ url: 'https://v2.example.com' }],
					data: {
						id: 'link-1',
						title: 'API Docs',
						url: 'https://v2.example.com'
					}
				}),
				makeLog({
					id: 'log-3',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Updated,
					updatedFields: ['title', 'url'],
					previousValues: [
						{ title: 'API Docs' },
						{ url: 'https://v2.example.com' }
					],
					updatedValues: [
						{ title: 'API Docs v3' },
						{ url: 'https://v3.example.com' }
					],
					data: {
						id: 'link-1',
						title: 'API Docs v3',
						url: 'https://v3.example.com'
					}
				})
			];

			const result = issueLinksActivities(
				logs,
				link,
				issue,
				employee,
				project,
				workspaceDetail,
				employee
			);

			expect(result).toHaveLength(3);
			expect(
				result.map(({ id, verb, field, old_value, new_value }) => ({
					id,
					verb,
					field,
					old_value,
					new_value
				}))
			).toEqual([
				{
					id: 'log-1link-10',
					verb: 'created',
					field: 'link',
					old_value: null,
					new_value: 'https://v1.example.com'
				},
				{
					id: 'log-2link-11',
					verb: 'updated',
					field: 'link',
					old_value: 'https://v1.example.com',
					new_value: 'https://v2.example.com'
				},
				{
					id: 'log-3link-12',
					verb: 'updated',
					field: 'link',
					old_value: 'https://v2.example.com',
					new_value: 'https://v3.example.com'
				}
			]);
		});

		it('handles title-only updates without url in previousValues or updatedValues', () => {
			const logs: IActivityLog[] = [
				makeLog({
					id: 'log-title-with-data',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Updated,
					updatedFields: ['title'],
					previousValues: [{ title: 'Old title' }],
					updatedValues: [{ title: 'New title' }],
					data: {
						title: 'New title',
						url: 'https://v2.example.com'
					}
				}),
				makeLog({
					id: 'log-title-no-data',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Updated,
					updatedFields: ['title'],
					previousValues: [{ title: 'Old title' }],
					updatedValues: [{ title: 'New title' }],
					data: null
				})
			];

			const result = issueLinksActivities(
				logs,
				link,
				issue,
				employee,
				project,
				workspaceDetail,
				employee
			);

			expect(result[0]).toMatchObject({
				verb: 'updated',
				old_value: null,
				new_value: 'https://v2.example.com'
			});
			expect(result[1]).toMatchObject({
				verb: 'updated',
				old_value: null,
				new_value: 'https://v3.example.com'
			});
		});

		it.each([
			['empty array', []],
			['null', null],
			['undefined', undefined],
			['SQLite fallback object', {}]
		])(
			'does not throw when previousValues is %s on an update log',
			(_label, previousValues) => {
				const result = issueLinksActivities(
					[
						makeLog({
							id: 'log-edge',
							entity: BaseEntityEnum.ResourceLink,
							entityId: link.id!,
							action: ActionTypeEnum.Updated,
							previousValues,
							updatedValues: undefined,
							data: { url: 'https://v2.example.com' }
						})
					],
					link,
					issue,
					employee,
					project,
					workspaceDetail,
					employee
				);

				expect(result).toHaveLength(1);
				expect(result[0]).toMatchObject({
					verb: 'updated',
					old_value: null,
					new_value: 'https://v2.example.com'
				});
			}
		);

		it('handles deleted link logs with null previousValues and sets new_value to null', () => {
			const logs: IActivityLog[] = [
				makeLog({
					id: 'log-del-data',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Deleted,
					previousValues: null,
					updatedValues: null,
					data: { url: 'https://v2.example.com' }
				}),
				makeLog({
					id: 'log-del-fallback',
					entity: BaseEntityEnum.ResourceLink,
					entityId: link.id!,
					action: ActionTypeEnum.Deleted,
					previousValues: [],
					updatedValues: [],
					data: null
				})
			];

			const result = issueLinksActivities(
				logs,
				link,
				issue,
				employee,
				project,
				workspaceDetail,
				employee
			);

			expect(result[0]).toMatchObject({
				verb: 'deleted',
				old_value: 'https://v2.example.com',
				new_value: null
			});
			expect(result[1]).toMatchObject({
				verb: 'deleted',
				old_value: 'https://v3.example.com',
				new_value: null
			});
		});

		it('falls back to link.url on Created when data omits url and returns [] for empty logs', () => {
			expect(
				issueLinksActivities(
					[],
					link,
					issue,
					employee,
					project,
					workspaceDetail,
					employee
				)
			).toEqual([]);

			const result = issueLinksActivities(
				[
					makeLog({
						id: 'log-created-no-data',
						entity: BaseEntityEnum.ResourceLink,
						entityId: link.id!,
						action: ActionTypeEnum.Created,
						data: undefined
					})
				],
				link,
				issue,
				employee,
				project,
				workspaceDetail,
				employee
			);

			expect(result[0]).toMatchObject({
				verb: 'created',
				old_value: null,
				new_value: 'https://v3.example.com'
			});
		});
	});

	describe('issueActivityLogTransformer', () => {
		it('keeps single-field scalar updates working as before', () => {
			const log = makeLog({
				id: 'log-single',
				action: ActionTypeEnum.Updated,
				updatedFields: ['title'],
				previousValues: [{ title: 'Old title' }],
				updatedValues: [{ title: 'New title' }]
			});

			const activities = issueActivityLogTransformer(
				log,
				issue,
				employee,
				project,
				workspaceDetail,
				sprint,
				employee,
				[employee],
				new Map()
			) as any[];

			expect(activities).toHaveLength(1);
			expect(activities[0]).toMatchObject({
				id: 'log-single0title',
				field: 'name',
				old_value: 'Old title',
				new_value: 'New title'
			});
		});

		it('reads scalar field values by key when filtered fields precede them', () => {
			const parentTasks = new Map<string, any>([
				[
					'parent-1',
					{
						id: 'parent-1',
						number: 10,
						project: { code: 'GZP', name: 'Gauzy Plane' }
					}
				],
				[
					'parent-2',
					{
						id: 'parent-2',
						number: 11,
						project: { code: 'GZP', name: 'Gauzy Plane' }
					}
				]
			]);
			const log = makeLog({
				id: 'log-multi',
				action: ActionTypeEnum.Updated,
				data: { status: 'done' },
				updatedFields: [
					'taskStatusId',
					'members',
					'tags',
					'modules',
					'parentId',
					'title',
					'priority',
					'dueDate',
					'resolvedAt',
					'organizationSprintId'
				],
				previousValues: [
					{ taskStatusId: 'status-1' },
					{ members: [] },
					{ tags: [] },
					{ modules: [] },
					{ parentId: 'parent-1' },
					{ title: 'Old title' },
					{ priority: 'low' },
					{ dueDate: '2027-01-01' },
					{ resolvedAt: null },
					{ organizationSprintId: 'sprint-1' }
				],
				updatedValues: [
					{ taskStatusId: 'status-2' },
					{ members: [{ id: 'employee-1', userId: 'user-1' }] },
					{ tags: [{ id: 'tag-1', name: 'bug' }] },
					{ modules: [{ id: 'mod-1', name: 'Core' }] },
					{ parentId: 'parent-2' },
					{ title: 'New title' },
					{ priority: 'high' },
					{ dueDate: '2027-01-10' },
					{ resolvedAt: '2027-01-02T12:00:00.000Z' },
					{ organizationSprintId: 'sprint-2' }
				]
			});

			const activities = issueActivityLogTransformer(
				log,
				issue,
				employee,
				project,
				workspaceDetail,
				sprint,
				employee,
				[employee],
				parentTasks
			) as any[];

			const byField = (field: string) =>
				activities.find((activity) => activity.field === field);

			expect(byField('name')).toMatchObject({
				old_value: 'Old title',
				new_value: 'New title'
			});
			expect(byField('priority')).toMatchObject({
				old_value: 'low',
				new_value: 'high'
			});
			expect(byField('target_date')).toMatchObject({
				old_value: '2027-01-01',
				new_value: '2027-01-10'
			});
			expect(byField('completed_at')).toMatchObject({
				old_value: null,
				new_value: '2027-01-02T12:00:00.000Z'
			});
			expect(byField('cycles')).toMatchObject({
				old_value: 'sprint-1',
				new_value: 'Sprint 2',
				new_identifier: 'sprint-2'
			});
			expect(byField('state')).toMatchObject({
				old_identifier: 'status-1',
				new_identifier: 'status-2'
			});
			expect(byField('parent')).toMatchObject({
				old_value: 'GZP-10',
				new_value: 'GZP-11'
			});
			expect(byField('assignees')).toMatchObject({
				new_value: 'Alice Example',
				new_identifier: 'employee-1'
			});
			expect(byField('labels')).toMatchObject({
				new_value: 'bug',
				new_identifier: 'tag-1'
			});
			expect(byField('modules')).toMatchObject({
				new_value: 'Core',
				new_identifier: 'mod-1'
			});
		});

		it('preserves falsy values (empty string, null, false, 0) in old_value and new_value', () => {
			const log = makeLog({
				id: 'log-falsy',
				action: ActionTypeEnum.Updated,
				updatedFields: [
					'modules',
					'description',
					'dueDate',
					'isDraft',
					'number',
					'organizationSprintId'
				],
				previousValues: [
					{ modules: [] },
					{ description: 'Old desc' },
					{ dueDate: '2027-01-01' },
					{ isDraft: true },
					{ number: 5 },
					{ organizationSprintId: 'sprint-1' }
				],
				updatedValues: [
					{ modules: [] },
					{ description: '' },
					{ dueDate: null },
					{ isDraft: false },
					{ number: 0 },
					{ organizationSprintId: null }
				]
			});

			const activities = issueActivityLogTransformer(
				log,
				issue,
				employee,
				project,
				workspaceDetail,
				sprint,
				employee,
				[employee],
				new Map()
			) as any[];

			const byField = (field: string) =>
				activities.find((activity) => activity.field === field);

			expect(byField('description')).toMatchObject({
				old_value: 'Old desc',
				new_value: ''
			});
			expect(byField('target_date')).toMatchObject({
				old_value: '2027-01-01',
				new_value: null
			});
			expect(byField('is_draft')).toMatchObject({
				old_value: true,
				new_value: false
			});
			expect(byField('sequence_id')).toMatchObject({
				old_value: 5,
				new_value: 0
			});
			expect(byField('cycles')).toMatchObject({
				old_value: 'sprint-1',
				new_identifier: null
			});
		});

		it('returns [] without throwing for Created or malformed logs with null or non-array fields', () => {
			const malformedLogs: IActivityLog[] = [
				makeLog({
					id: 'log-created-null',
					action: ActionTypeEnum.Created,
					updatedFields: null,
					previousValues: null,
					updatedValues: null
				}),
				makeLog({
					id: 'log-sqlite-object',
					action: ActionTypeEnum.Updated,
					updatedFields: {},
					previousValues: {},
					updatedValues: {}
				})
			];

			for (const malformed of malformedLogs) {
				const result = issueActivityLogTransformer(
					malformed,
					issue,
					employee,
					project,
					workspaceDetail,
					sprint,
					employee,
					[employee],
					new Map()
				);
				expect(result).toEqual([]);
			}

			const logWithNullEntries = makeLog({
				id: 'log-null-entries',
				action: ActionTypeEnum.Updated,
				updatedFields: ['title'],
				previousValues: [null, { title: 'Before' }],
				updatedValues: [null, { title: 'After' }]
			});

			const recovered = issueActivityLogTransformer(
				[...malformedLogs, logWithNullEntries],
				issue,
				employee,
				project,
				workspaceDetail,
				sprint,
				employee,
				[employee],
				new Map()
			) as any[];

			expect(recovered).toHaveLength(1);
			expect(recovered[0]).toMatchObject({
				field: 'name',
				old_value: 'Before',
				new_value: 'After'
			});
		});
	});
});
