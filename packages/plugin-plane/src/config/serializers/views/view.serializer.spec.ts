/// <reference types="jest" />
import { VisibilityLevelEnum } from '@ever-gauzy/plugin-integration-plane-models';
import {
	filtersToQueryParams,
	updateViewInputTransformer
} from './view.serializer';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const MODULE_ID = '33333333-3333-4333-8333-333333333333';
const SPRINT_ID = '44444444-4444-4444-8444-444444444444';

describe('updateViewInputTransformer', () => {
	it('maps projectId, organizationId, moduleId, and sprintId to their exact keys on a full update', () => {
		const result = updateViewInputTransformer(
			{
				name: 'Full View',
				description: 'Updated description',
				access: 1,
				filters: { priority: ['high'] },
				rich_filters: { priority: ['urgent'] },
				display_filters: { layout: 'list', group_by: 'state' },
				display_properties: { priority: true, state: true }
			},
			PROJECT_ID,
			ORG_ID,
			MODULE_ID,
			SPRINT_ID
		);

		expect(result).toEqual({
			name: 'Full View',
			description: 'Updated description',
			visibilityLevel: VisibilityLevelEnum.TEAM_AND_PROJECT,
			queryParams: filtersToQueryParams({ priority: ['urgent'] }),
			filterOptions: { priority: ['urgent'] },
			displayOptions: { layout: 'list', group_by: 'state' },
			properties: { priority: true, state: true },
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			projectModuleId: MODULE_ID,
			organizationSprintId: SPRINT_ID
		});
	});

	it('omits untouched fields and unset relational IDs on a partial rename', () => {
		const result = updateViewInputTransformer(
			{ name: 'Renamed' },
			PROJECT_ID,
			ORG_ID
		);

		expect(result).toEqual({
			name: 'Renamed',
			organizationId: ORG_ID,
			projectId: PROJECT_ID
		});
		expect(result).not.toHaveProperty('organizationSprintId');
		expect(result).not.toHaveProperty('projectModuleId');
		expect(result).not.toHaveProperty('filterOptions');
		expect(result).not.toHaveProperty('queryParams');
		expect(result).not.toHaveProperty('displayOptions');
		expect(result).not.toHaveProperty('properties');
		expect(result).not.toHaveProperty('visibilityLevel');
		expect(result).not.toHaveProperty('description');
	});

	it('omits projectId and empty relational IDs for workspace views', () => {
		expect(
			updateViewInputTransformer(
				{ name: 'Workspace View' },
				undefined,
				ORG_ID
			)
		).toEqual({
			name: 'Workspace View',
			organizationId: ORG_ID
		});

		expect(
			updateViewInputTransformer(
				{ name: 'Empty IDs' },
				'',
				ORG_ID,
				'',
				''
			)
		).toEqual({
			name: 'Empty IDs',
			organizationId: ORG_ID
		});
	});

	it('applies filters when rich_filters is omitted instead of eclipsing them', () => {
		const filters = { priority: ['high'], state: ['state-1'] };
		const result = updateViewInputTransformer(
			{ filters },
			PROJECT_ID,
			ORG_ID
		);

		expect(result).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			filterOptions: filters,
			queryParams: filtersToQueryParams(filters)
		});
		expect(result.queryParams).toMatchObject({
			priorities: ['high'],
			statusIds: ['state-1']
		});
	});

	it('prefers rich_filters over filters and allows clearing filters explicitly', () => {
		const richOverrides = updateViewInputTransformer(
			{
				filters: { priority: ['high'] },
				rich_filters: { priority: ['urgent'] }
			},
			PROJECT_ID,
			ORG_ID
		);
		expect(richOverrides).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			filterOptions: { priority: ['urgent'] },
			queryParams: filtersToQueryParams({ priority: ['urgent'] })
		});

		const clearedByRich = updateViewInputTransformer(
			{
				filters: { priority: ['high'] },
				rich_filters: {}
			},
			PROJECT_ID,
			ORG_ID
		);
		expect(clearedByRich).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			filterOptions: {},
			queryParams: filtersToQueryParams({})
		});

		const clearedByFilters = updateViewInputTransformer(
			{ filters: {} },
			PROJECT_ID,
			ORG_ID
		);
		expect(clearedByFilters).toEqual({
			organizationId: ORG_ID,
			projectId: PROJECT_ID,
			filterOptions: {},
			queryParams: filtersToQueryParams({})
		});
	});

	it('handles partial updates of description, access, display_filters, and display_properties', () => {
		expect(updateViewInputTransformer({ description: '' })).toEqual({
			description: ''
		});

		expect(updateViewInputTransformer({ access: 1 })).toEqual({
			visibilityLevel: VisibilityLevelEnum.TEAM_AND_PROJECT
		});
		expect(updateViewInputTransformer({ access: 2 })).toEqual({
			visibilityLevel: VisibilityLevelEnum.ORGANIZATION
		});
		expect(updateViewInputTransformer({ access: 0 })).toEqual({
			visibilityLevel: VisibilityLevelEnum.ORGANIZATION
		});

		expect(
			updateViewInputTransformer({
				display_filters: { layout: 'kanban', show_empty_groups: true }
			})
		).toEqual({
			displayOptions: { layout: 'kanban', show_empty_groups: true }
		});

		expect(
			updateViewInputTransformer({
				display_properties: { assignee: true, priority: false }
			})
		).toEqual({
			properties: { assignee: true, priority: false }
		});
	});

	it('handles empty and null-filter payloads without throwing', () => {
		expect(updateViewInputTransformer({})).toEqual({});

		expect(
			updateViewInputTransformer(
				{ filters: null as any },
				undefined,
				ORG_ID
			)
		).toEqual({
			organizationId: ORG_ID
		});

		expect(
			updateViewInputTransformer(
				{ rich_filters: null as any, filters: null as any },
				undefined,
				ORG_ID
			)
		).toEqual({
			organizationId: ORG_ID
		});

		const fallbackToFilters = updateViewInputTransformer(
			{ rich_filters: null as any, filters: { priority: ['low'] } },
			undefined,
			ORG_ID
		);
		expect(fallbackToFilters.filterOptions).toEqual({
			priority: ['low']
		});
		expect(fallbackToFilters.queryParams).toMatchObject({
			priorities: ['low']
		});
	});
});
