import { ValidationPipe } from '@nestjs/common';
import { VisibilityLevelEnum } from '@ever-gauzy/plugin-integration-plane-models';
import { filtersToQueryParams } from '../../config/serializers/views/view.serializer';
import { IssueViewService } from './view.service';
import { UpdateViewDTO } from './dto/update-issue-view.dto';

jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));
jest.mock('../../config/credentials', () => ({
	...jest.requireActual('../../config/credentials'),
	getCurrentOrganizationSlug: () => '11111111-1111-4111-8111-111111111111'
}));

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const VIEW_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';
const VALID_SPRINT_ID = '44444444-4444-4444-8444-444444444444';

/**
 * Gauzy stand-in for `PUT /task-views/:id` (`TaskViewService.saveVersioned`):
 * applies only submitted keys as a partial update, rejects unknown `organizationSprintId` FKs,
 * and returns the updated stored view.
 */
function setup(projectId: string | null = PROJECT_ID) {
	const initialFilters = { priority: ['high'] };
	const stored: Record<string, any> = {
		id: VIEW_ID,
		name: 'Original View',
		description: 'Original description',
		visibilityLevel: VisibilityLevelEnum.TEAM_AND_PROJECT,
		filterOptions: initialFilters,
		queryParams: filtersToQueryParams(initialFilters),
		displayOptions: { layout: 'list', group_by: 'state' },
		properties: { priority: true, state: true },
		organizationId: ORG_ID,
		...(projectId ? { projectId } : {})
	};
	const requests: Array<{ method: string; path: string; body?: any }> = [];
	const puts: Record<string, any>[] = [];
	const service: any = Object.create(IssueViewService.prototype);
	service.path = '/task-views';
	Object.defineProperty(service, 'logger', {
		value: { error: () => undefined }
	});
	service._userFavoriteService = {
		findEmployeeFavoriteEntityIds: async () => [VIEW_ID]
	};
	service.apiFetch = async ({ method, path, body }: any) => {
		const sent =
			body !== undefined ? JSON.parse(JSON.stringify(body)) : undefined;
		requests.push({ method, path, body: sent });
		if (method !== 'PUT') {
			throw new Error(`Unexpected ${method} request to ${path}`);
		}
		if (
			sent.organizationSprintId !== undefined &&
			sent.organizationSprintId !== VALID_SPRINT_ID
		) {
			throw new Error(
				`Foreign key constraint violation for organizationSprintId=${sent.organizationSprintId}`
			);
		}
		puts.push(sent);
		Object.assign(stored, sent);
		return { data: { ...stored } };
	};
	return { service: service as IssueViewService, puts, requests, stored };
}

const parse = (body: object) =>
	new ValidationPipe({ transform: false }).transform(body, {
		type: 'body',
		metatype: UpdateViewDTO
	});

describe('IssueViewService.update', () => {
	it('renames a project view without sending organizationSprintId or wiping untouched fields', async () => {
		const { service, puts, requests } = setup(PROJECT_ID);

		const updated: any = await service.update(
			VIEW_ID,
			await parse({ name: 'Renamed View' }),
			PROJECT_ID
		);

		expect(requests).toHaveLength(1);
		expect(requests[0].method).toBe('PUT');
		expect(requests[0].path).toBe(`/task-views/${VIEW_ID}`);
		expect(puts[0]).toEqual({
			name: 'Renamed View',
			organizationId: ORG_ID,
			projectId: PROJECT_ID
		});
		expect(updated).toMatchObject({
			id: VIEW_ID,
			name: 'Renamed View',
			description: 'Original description',
			access: VisibilityLevelEnum.TEAM_AND_PROJECT,
			filters: { priority: ['high'] },
			display_filters: { layout: 'list', group_by: 'state' },
			display_properties: { priority: true, state: true },
			workspace: ORG_ID,
			project: PROJECT_ID,
			is_favorite: true
		});
	});

	it('updates a workspace view without sending projectId or organizationSprintId', async () => {
		const { service, puts } = setup(null);

		const updated: any = await service.update(
			VIEW_ID,
			await parse({ name: 'Renamed Workspace View' })
		);

		expect(puts[0]).toEqual({
			name: 'Renamed Workspace View',
			organizationId: ORG_ID
		});
		expect(puts[0]).not.toHaveProperty('projectId');
		expect(puts[0]).not.toHaveProperty('organizationSprintId');
		expect(updated).toMatchObject({
			id: VIEW_ID,
			name: 'Renamed Workspace View',
			description: 'Original description',
			access: VisibilityLevelEnum.TEAM_AND_PROJECT,
			filters: { priority: ['high'] },
			display_filters: { layout: 'list', group_by: 'state' },
			display_properties: { priority: true, state: true },
			workspace: ORG_ID
		});
		expect(updated.project).toBeUndefined();
	});

	it('updates filters through UpdateViewDTO without eclipsing them or overwriting other fields', async () => {
		const { service, puts } = setup(PROJECT_ID);

		const updated: any = await service.update(
			VIEW_ID,
			await parse({ filters: { priority: ['urgent'] } }),
			PROJECT_ID
		);

		expect(puts[0]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			filterOptions: { priority: ['urgent'] },
			queryParams: JSON.parse(
				JSON.stringify(filtersToQueryParams({ priority: ['urgent'] }))
			)
		});
		expect(updated).toMatchObject({
			name: 'Original View',
			description: 'Original description',
			access: VisibilityLevelEnum.TEAM_AND_PROJECT,
			filters: { priority: ['urgent'] },
			display_filters: { layout: 'list', group_by: 'state' },
			display_properties: { priority: true, state: true }
		});
		expect(updated.query?.priority).toEqual(['urgent']);
	});

	it('allows explicitly clearing filters without touching other fields', async () => {
		const { service, puts } = setup(PROJECT_ID);

		const updated: any = await service.update(
			VIEW_ID,
			await parse({ filters: {} }),
			PROJECT_ID
		);

		expect(puts[0].filterOptions).toEqual({});
		expect(puts[0].queryParams).toMatchObject({ priorities: [] });
		expect(puts[0]).not.toHaveProperty('name');
		expect(puts[0]).not.toHaveProperty('displayOptions');
		expect(puts[0]).not.toHaveProperty('properties');
		expect(puts[0]).not.toHaveProperty('visibilityLevel');
		expect(updated).toMatchObject({
			name: 'Original View',
			filters: {},
			display_filters: { layout: 'list', group_by: 'state' },
			display_properties: { priority: true, state: true },
			access: VisibilityLevelEnum.TEAM_AND_PROJECT
		});
	});

	it('supports partial updates of display_filters, display_properties, access, and empty description', async () => {
		const { service, puts } = setup(PROJECT_ID);

		await service.update(
			VIEW_ID,
			await parse({ display_filters: { layout: 'kanban' } }),
			PROJECT_ID
		);
		expect(puts[0]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			displayOptions: { layout: 'kanban' }
		});

		await service.update(
			VIEW_ID,
			await parse({ display_properties: { assignee: true } }),
			PROJECT_ID
		);
		expect(puts[1]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			properties: { assignee: true }
		});

		await service.update(VIEW_ID, await parse({ access: 2 }), PROJECT_ID);
		expect(puts[2]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			visibilityLevel: VisibilityLevelEnum.ORGANIZATION
		});

		const updated: any = await service.update(
			VIEW_ID,
			await parse({ description: '' }),
			PROJECT_ID
		);
		expect(puts[3]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			description: ''
		});
		expect(updated).toMatchObject({
			name: 'Original View',
			description: '',
			access: VisibilityLevelEnum.ORGANIZATION,
			filters: { priority: ['high'] },
			display_filters: { layout: 'kanban' },
			display_properties: { assignee: true }
		});
	});

	it('prefers rich_filters over filters and handles empty or null-filter payloads', async () => {
		const { service, puts } = setup(PROJECT_ID);

		await service.update(
			VIEW_ID,
			{
				filters: { priority: ['low'] },
				rich_filters: { priority: ['urgent'] }
			},
			PROJECT_ID
		);
		expect(puts[0].filterOptions).toEqual({ priority: ['urgent'] });
		expect(puts[0].queryParams).toMatchObject({ priorities: ['urgent'] });

		await service.update(VIEW_ID, await parse({}), PROJECT_ID);
		expect(puts[1]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID
		});

		await service.update(VIEW_ID, { filters: null as any }, PROJECT_ID);
		expect(puts[2]).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID
		});
	});
});
