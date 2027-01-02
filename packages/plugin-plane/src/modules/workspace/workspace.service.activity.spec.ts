/// <reference types="jest" />
jest.mock('uuid', () => ({
	v4: () => '00000000-0000-4000-8000-000000000000',
	validate: () => true
}));
jest.mock('../../config/credentials', () => ({
	...jest.requireActual('../../config/credentials'),
	currentEmployeeId: () => 'employee-1',
	currentTenantId: () => 'tenant-1',
	getCurrentOrganizationSlug: () => 'org-1',
	getCurrentTenantId: () => 'tenant-1'
}));

import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ActionTypeEnum } from '@ever-gauzy/plugin-integration-plane-models';
import { WorkspaceService } from './workspace.service';

describe('WorkspaceService.findRecentIssueActivity', () => {
	function createService(logs: any[]) {
		const service = Object.create(
			WorkspaceService.prototype
		) as WorkspaceService;
		Object.assign(service, {
			_activityService: {
				findAll: async () => logs
			},
			_issueService: {
				findAllExternal: async () => ({ items: [] }),
				getExternalIssue: async (id: string) => ({
					id,
					title: 'Task 1',
					projectId: 'project-1',
					project: { id: 'project-1', members: [] },
					taskSprintHistories: []
				}),
				getIssueCommentDetails: async (id: string) => ({
					actor: { id: 'employee-1' },
					issue: { id },
					project: { id: 'project-1' },
					workspace: { id: 'workspace-1' }
				})
			}
		});
		return service;
	}

	beforeEach(() => {
		jest.spyOn(Logger.prototype, 'error').mockImplementation(
			() => undefined
		);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('resolves multi-field updates accurately when filtered fields precede scalar fields', async () => {
		const service = createService([
			{
				id: 'log-multi',
				entityId: 'task-1',
				employeeId: 'employee-1',
				action: ActionTypeEnum.Updated,
				createdAt: '2027-01-02T11:00:00.000Z',
				updatedFields: ['modules', 'priority'],
				previousValues: [{ modules: [] }, { priority: 'low' }],
				updatedValues: [
					{ modules: [{ id: 'mod-1', name: 'Core' }] },
					{ priority: 'high' }
				]
			}
		]);

		const activities = await service.findRecentIssueActivity();
		const priorityActivity = activities.find(
			(activity: any) => activity.field === 'priority'
		);

		expect(priorityActivity).toMatchObject({
			old_value: 'low',
			new_value: 'high'
		});
	});

	it('skips SQLite non-array fallback logs without throwing', async () => {
		const service = createService([
			{
				id: 'log-sqlite-fallback',
				entityId: 'task-1',
				employeeId: 'employee-1',
				action: ActionTypeEnum.Updated,
				createdAt: '2027-01-02T12:00:00.000Z',
				updatedFields: [],
				previousValues: {},
				updatedValues: {}
			},
			{
				id: 'log-non-array-fields',
				entityId: 'task-1',
				employeeId: 'employee-1',
				action: ActionTypeEnum.Updated,
				createdAt: '2027-01-02T11:30:00.000Z',
				updatedFields: {},
				previousValues: {},
				updatedValues: {}
			},
			{
				id: 'log-valid',
				entityId: 'task-1',
				employeeId: 'employee-1',
				action: ActionTypeEnum.Updated,
				createdAt: '2027-01-02T11:00:00.000Z',
				updatedFields: ['title'],
				previousValues: [{ title: 'Before' }],
				updatedValues: [{ title: 'After' }]
			}
		]);

		const activities = await service.findRecentIssueActivity();

		expect(activities).toHaveLength(1);
		expect(activities[0]).toMatchObject({
			field: 'name',
			old_value: 'Before',
			new_value: 'After'
		});
	});
});
