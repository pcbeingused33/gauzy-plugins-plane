import 'reflect-metadata';
import qs from 'qs';
import {
	BadGatewayException,
	NotFoundException,
	ValidationPipe
} from '@nestjs/common';
import { RolesEnum } from '@ever-gauzy/plugin-integration-plane-models';
import { updateProjectInputTransformer } from '../../config/serializers/projects/projects.serializer';
import { ProjectController } from './project.controller';
import { ProjectService } from './project.service';
import { UpdateProjectDTO } from './dto/update-project.dto';

jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));
jest.mock('../../config/credentials', () => ({
	...jest.requireActual('../../config/credentials'),
	currentEmployeeId: () => '99999999-9999-4999-8999-999999999999',
	currentTenantId: () => 'tenant',
	getCurrentOrganizationSlug: () => 'organization',
	getCurrentTenantId: () => 'tenant'
}));

const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const LEAD_1 = '11111111-1111-4111-8111-111111111111';
const MGR_ROLE_ONLY = '33333333-3333-4333-8333-333333333333';
const MEM_1 = '44444444-4444-4444-8444-444444444444';
const MEM_2 = '55555555-5555-4555-8555-555555555555';
const ASSIGNEE_1 = '66666666-6666-4666-8666-666666666666';
const ASSIGNEE_2 = '77777777-7777-4777-8777-777777777777';
const ORDINARY_ROLE_MEM = '88888888-8888-4888-8888-888888888888';
const CURRENT_EMPLOYEE_ID = '99999999-9999-4999-8999-999999999999';
const VIEWER_ROLE_MEM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNLOADED_ROLE_MEM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MANAGER_ROLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMPLOYEE_ROLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VIEWER_ROLE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const MANAGER_ROLE = { id: MANAGER_ROLE_ID, name: RolesEnum.MANAGER };
const EMPLOYEE_ROLE = { id: EMPLOYEE_ROLE_ID, name: RolesEnum.EMPLOYEE };
const VIEWER_ROLE = { id: VIEWER_ROLE_ID, name: RolesEnum.VIEWER };

type PutCall = { path: string; body: Record<string, any> };

function parseRequestedRelations(query?: string): Set<string> {
	if (!query) return new Set();
	const parsed = qs.parse(query) as Record<string, any>;
	const raw = parsed.relations;
	if (Array.isArray(raw)) {
		return new Set(raw.map(String));
	}
	if (raw && typeof raw === 'object') {
		return new Set(Object.values(raw).map(String));
	}
	return new Set();
}

/**
 * Gauzy stand-in mirroring `OrganizationProjectService.update` and
 * `updateOrganizationProjectMembers` (`organization-project.service.ts`):
 * - GET populates `members` / `members.role` only when requested in `relations`;
 * - JSON PUT updates only the keys serialized in the request body;
 * - when either `memberIds` or `managerIds` is an array, both must be arrays
 *   (`[...memberIds, ...managerIds]`), `role` is set to `MANAGER` or `null`,
 *   and `isManager` stays separate from `role` unless `flagsManagers` is true
 *   (`CHANGE_SELECTED_EMPLOYEE` permission).
 */
function setup(
	overrides: Record<string, any> = {},
	{ flagsManagers = false }: { flagsManagers?: boolean } = {}
) {
	const stored: Record<string, any> = {
		id: PROJECT_ID,
		name: 'Private Project',
		code: 'PRIV',
		description: 'Original description',
		startDate: '2026-12-01T00:00:00.000Z',
		endDate: '2026-12-31T00:00:00.000Z',
		imageUrl: 'https://example.com/cover.png',
		public: false,
		defaultAssigneeId: ASSIGNEE_1,
		isArchived: false,
		archivedAt: null,
		isTaskSizeEstimationEnabled: true,
		tenantId: 'tenant',
		organizationId: 'organization',
		members: [
			{
				employeeId: LEAD_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: { ...MANAGER_ROLE }
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: MANAGER_ROLE_ID,
				role: { ...MANAGER_ROLE }
			},
			{
				employeeId: ORDINARY_ROLE_MEM,
				isManager: false,
				roleId: EMPLOYEE_ROLE_ID,
				role: { ...EMPLOYEE_ROLE }
			},
			{
				employeeId: MEM_1,
				isManager: false,
				roleId: null,
				role: null
			}
		],
		...overrides
	};
	const puts: PutCall[] = [];

	const cloneMember = (m: any) => ({
		...m,
		role: m.role ? { ...m.role } : null
	});

	const service: any = Object.create(ProjectService.prototype);
	service.path = '/organization-projects';
	Object.defineProperty(service, 'logger', {
		value: { error: () => undefined, warn: () => undefined }
	});
	service.apiFetch = async ({ method, path, query, body }: any) => {
		if (method === 'GET') {
			const requestedRelations = parseRequestedRelations(query);
			const includeMembers =
				requestedRelations.has('members') ||
				Array.from(requestedRelations).some((r) =>
					r.startsWith('members.')
				);
			const includeMemberRole = requestedRelations.has('members.role');
			const data: Record<string, any> = { ...stored };
			if (includeMembers) {
				data.members = stored.members.map((m: any) => {
					const { role, ...columns } = m;
					return includeMemberRole
						? { ...columns, role: role ? { ...role } : null }
						: { ...columns };
				});
			} else {
				delete data.members;
			}
			return { data };
		}
		const sent = JSON.parse(JSON.stringify(body));
		puts.push({ path, body: sent });

		if (path === `/organization-projects/setting/${PROJECT_ID}`) {
			stored.isTaskSizeEstimationEnabled =
				sent.isTaskSizeEstimationEnabled;
			return { data: { ...stored } };
		}

		const { memberIds, managerIds, ...restSent } = sent;
		Object.assign(stored, restSent);

		if (Array.isArray(managerIds) || Array.isArray(memberIds)) {
			if (!Array.isArray(memberIds) || !Array.isArray(managerIds)) {
				throw new TypeError(
					'Both memberIds and managerIds must be arrays'
				);
			}
			const existingByEmployee = new Map<string, any>(
				stored.members.map((m: any) => [m.employeeId, m])
			);
			const managerSet = new Set(managerIds.filter(Boolean));
			const employeeIds = Array.from(
				new Set([...memberIds, ...managerIds].filter(Boolean))
			);
			stored.members = employeeIds.map((employeeId) => {
				const existing = existingByEmployee.get(employeeId);
				const isManager = managerSet.has(employeeId);
				const newRole = isManager ? { ...MANAGER_ROLE } : null;
				const flag = flagsManagers
					? isManager
					: isManager && !!existing?.isManager;
				return {
					employeeId,
					isManager: flag,
					roleId: newRole?.id ?? null,
					role: newRole
				};
			});
		}

		return {
			data: {
				...stored,
				members: stored.members.map(cloneMember)
			}
		};
	};

	const controller: any = Object.create(ProjectController.prototype);
	controller._projectService = service;

	return {
		service: service as ProjectService,
		controller: controller as ProjectController,
		puts,
		stored
	};
}

const parse = (body: object): Promise<UpdateProjectDTO> =>
	new ValidationPipe({ transform: false }).transform(body, {
		type: 'body',
		metatype: UpdateProjectDTO
	});

describe('ProjectService.update', () => {
	it('archives and unarchives a private project without flipping visibility or replacing managers', async () => {
		const { controller, puts, stored } = setup();
		const initialMembers = JSON.parse(JSON.stringify(stored.members));

		const archived = await controller.archive(PROJECT_ID);

		expect(puts).toHaveLength(1);
		expect(puts[0].path).toBe(`/organization-projects/${PROJECT_ID}`);
		expect(puts[0].body).not.toHaveProperty('memberIds');
		expect(puts[0].body).not.toHaveProperty('managerIds');
		expect(puts[0].body).not.toHaveProperty('members');
		expect(puts[0].body).not.toHaveProperty('isTaskSizeEstimationEnabled');
		expect(stored.public).toBe(false);
		expect(stored.isArchived).toBe(true);
		expect(stored.archivedAt).toEqual(expect.any(String));
		expect(stored.members).toEqual(initialMembers);
		expect(archived.network).toBe(0);
		expect(archived.project_lead).toBe(LEAD_1);

		const restored = await controller.unarchive(PROJECT_ID);

		expect(puts).toHaveLength(2);
		expect(puts[1].body).not.toHaveProperty('memberIds');
		expect(puts[1].body).not.toHaveProperty('managerIds');
		expect(puts[1].body).not.toHaveProperty('members');
		expect(puts[1].body).not.toHaveProperty('isTaskSizeEstimationEnabled');
		expect(stored.public).toBe(false);
		expect(stored.isArchived).toBe(false);
		expect(stored.archivedAt).toBeNull();
		expect(stored.members).toEqual(initialMembers);
		expect(restored.network).toBe(0);
		expect(restored.archived_at).toBeNull();
		expect(restored.project_lead).toBe(LEAD_1);
	});

	it('preserves visibility, untouched fields, and memberships on partial edits', async () => {
		const { service, puts, stored } = setup();
		const initialMembers = JSON.parse(JSON.stringify(stored.members));

		const renamed = await service.update(
			PROJECT_ID,
			await parse({ name: 'Renamed Project' })
		);

		expect(puts[0].body).toMatchObject({
			name: 'Renamed Project',
			code: 'PRIV',
			description: 'Original description',
			startDate: '2026-12-01T00:00:00.000Z',
			endDate: '2026-12-31T00:00:00.000Z',
			imageUrl: 'https://example.com/cover.png',
			public: false,
			defaultAssigneeId: ASSIGNEE_1
		});
		expect(puts[0].body).not.toHaveProperty('memberIds');
		expect(puts[0].body).not.toHaveProperty('managerIds');
		expect(puts[0].body).not.toHaveProperty('members');
		expect(puts[0].body).not.toHaveProperty('isTaskSizeEstimationEnabled');
		expect(stored.members).toEqual(initialMembers);
		expect(renamed.network).toBe(0);

		await service.update(PROJECT_ID, await parse({ description: '' }));
		expect(stored.description).toBe('');
		expect(stored.name).toBe('Renamed Project');
		expect(stored.public).toBe(false);

		await service.update(PROJECT_ID, await parse({ identifier: 'NEWC' }));
		expect(stored.code).toBe('NEWC');
		expect(stored.public).toBe(false);

		await service.update(
			PROJECT_ID,
			await parse({ cover_image: 'https://example.com/new.png' })
		);
		expect(stored.imageUrl).toBe('https://example.com/new.png');
		expect(stored.public).toBe(false);

		await service.update(
			PROJECT_ID,
			await parse({ default_assignee: ASSIGNEE_2 } as any)
		);
		expect(stored.defaultAssigneeId).toBe(ASSIGNEE_2);
		expect(stored.public).toBe(false);

		await service.update(
			PROJECT_ID,
			await parse({ default_assignee: null } as any)
		);
		expect(stored.defaultAssigneeId).toBeNull();
		expect(stored.public).toBe(false);

		const newStart = new Date('2027-01-10T00:00:00.000Z');
		const newEnd = new Date('2027-02-10T00:00:00.000Z');
		await service.update(
			PROJECT_ID,
			await parse({ start_date: newStart, target_date: newEnd })
		);
		expect(stored.startDate).toBe(newStart.toISOString());
		expect(stored.endDate).toBe(newEnd.toISOString());
		expect(stored.public).toBe(false);

		const withEstimate = await service.update(
			PROJECT_ID,
			await parse({ name: 'With Estimate Off', estimate: null } as any)
		);
		const lastTwo = puts.slice(-2);
		expect(lastTwo.map((p) => p.path)).toEqual([
			`/organization-projects/${PROJECT_ID}`,
			`/organization-projects/setting/${PROJECT_ID}`
		]);
		expect(lastTwo[0].body).not.toHaveProperty(
			'isTaskSizeEstimationEnabled'
		);
		expect(lastTwo[0].body).not.toHaveProperty('memberIds');
		expect(lastTwo[0].body).not.toHaveProperty('managerIds');
		expect(stored.name).toBe('With Estimate Off');
		expect(stored.public).toBe(false);
		expect(stored.members).toEqual(initialMembers);
		expect(withEstimate.estimate).toBeNull();
	});

	it('updates visibility only when network is explicitly provided and ignores network: null', async () => {
		const { service, puts, stored } = setup();
		const initialMembers = JSON.parse(JSON.stringify(stored.members));

		const madePublic = await service.update(
			PROJECT_ID,
			await parse({ network: 2 })
		);
		expect(puts[0].body.public).toBe(true);
		expect(puts[0].body).not.toHaveProperty('memberIds');
		expect(puts[0].body).not.toHaveProperty('managerIds');
		expect(stored.members).toEqual(initialMembers);
		expect(madePublic.network).toBe(2);

		const madePrivate = await service.update(
			PROJECT_ID,
			await parse({ network: 0 })
		);
		expect(puts[1].body.public).toBe(false);
		expect(puts[1].body).not.toHaveProperty('memberIds');
		expect(puts[1].body).not.toHaveProperty('managerIds');
		expect(stored.members).toEqual(initialMembers);
		expect(madePrivate.network).toBe(0);

		const nullOnly = await service.update(
			PROJECT_ID,
			await parse({ network: null } as any)
		);
		expect(puts).toHaveLength(2);
		expect(stored.public).toBe(false);
		expect(nullOnly.network).toBe(0);

		await service.update(
			PROJECT_ID,
			await parse({ name: 'Still Private', network: null } as any)
		);
		expect(puts).toHaveLength(3);
		expect(puts[2].body.public).toBe(false);
		expect(stored.public).toBe(false);
		expect(stored.name).toBe('Still Private');
	});

	it('updates project_lead while keeping all existing members and clears managerIds on null or empty string', async () => {
		const { service, puts, stored } = setup({}, { flagsManagers: true });

		const reassigned = await service.update(
			PROJECT_ID,
			await parse({ project_lead: MEM_1 })
		);

		expect(puts[0].body.memberIds).toEqual([
			LEAD_1,
			MGR_ROLE_ONLY,
			ORDINARY_ROLE_MEM,
			MEM_1
		]);
		expect(puts[0].body.managerIds).toEqual([MEM_1]);
		expect(puts[0].body.public).toBe(false);
		expect(stored.members).toEqual([
			{
				employeeId: LEAD_1,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: ORDINARY_ROLE_MEM,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: MEM_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			}
		]);
		expect(reassigned.project_lead).toBe(MEM_1);
		expect(reassigned.network).toBe(0);

		await service.update(
			PROJECT_ID,
			await parse({ project_lead: null } as any)
		);
		expect(puts[1].body.memberIds).toEqual([
			LEAD_1,
			MGR_ROLE_ONLY,
			ORDINARY_ROLE_MEM,
			MEM_1
		]);
		expect(puts[1].body.managerIds).toEqual([]);
		expect(puts[1].body.managerIds).not.toContain(CURRENT_EMPLOYEE_ID);
		expect(stored.members.filter((m: any) => m.isManager)).toEqual([]);
		expect(stored.members.filter((m: any) => m.roleId !== null)).toEqual(
			[]
		);

		await service.update(PROJECT_ID, await parse({ project_lead: '' }));
		expect(puts[2].body.memberIds).toEqual([
			LEAD_1,
			MGR_ROLE_ONLY,
			ORDINARY_ROLE_MEM,
			MEM_1
		]);
		expect(puts[2].body.managerIds).toEqual([]);
		expect(puts[2].body.managerIds).not.toContain(CURRENT_EMPLOYEE_ID);
	});

	it('updates members without project_lead while preserving flagged and role-only managers without promoting ordinary roles', async () => {
		const { service, puts, stored } = setup();

		await service.update(
			PROJECT_ID,
			await parse({
				members: [ORDINARY_ROLE_MEM, MEM_1, { member_id: MEM_2 }]
			})
		);

		expect(puts[0].body.memberIds).toEqual([
			ORDINARY_ROLE_MEM,
			MEM_1,
			MEM_2
		]);
		expect(puts[0].body.managerIds).toEqual([LEAD_1, MGR_ROLE_ONLY]);
		expect(puts[0].body.managerIds).not.toContain(ORDINARY_ROLE_MEM);
		expect(puts[0].body.managerIds).not.toContain(CURRENT_EMPLOYEE_ID);
		expect(puts[0].body.public).toBe(false);
		expect(stored.members).toEqual([
			{
				employeeId: ORDINARY_ROLE_MEM,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: MEM_1,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: MEM_2,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: LEAD_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			}
		]);

		await service.update(PROJECT_ID, await parse({ members: [] }));
		expect(puts[1].body.memberIds).toEqual([]);
		expect(puts[1].body.managerIds).toEqual([LEAD_1, MGR_ROLE_ONLY]);
		expect(puts[1].body.managerIds).not.toContain(CURRENT_EMPLOYEE_ID);
		expect(stored.members).toEqual([
			{
				employeeId: LEAD_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			}
		]);

		await service.update(PROJECT_ID, await parse({ members: null } as any));
		expect(puts[2].body.memberIds).toEqual([]);
		expect(puts[2].body.managerIds).toEqual([LEAD_1, MGR_ROLE_ONLY]);
		expect(puts[2].body.managerIds).not.toContain(CURRENT_EMPLOYEE_ID);
		expect(stored.members).toEqual([
			{
				employeeId: LEAD_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			}
		]);
	});

	it('removes an ordinary-role member omitted from a members-only edit instead of keeping them as a manager', async () => {
		const { service, puts, stored } = setup();

		await service.update(
			PROJECT_ID,
			await parse({ members: [MEM_1, { member_id: MEM_2 }] })
		);

		expect(puts[0].body.memberIds).toEqual([MEM_1, MEM_2]);
		expect(puts[0].body.managerIds).toEqual([LEAD_1, MGR_ROLE_ONLY]);
		expect(puts[0].body.managerIds).not.toContain(ORDINARY_ROLE_MEM);
		expect(stored.members).toEqual([
			{
				employeeId: MEM_1,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: MEM_2,
				isManager: false,
				roleId: null,
				role: null
			},
			{
				employeeId: LEAD_1,
				isManager: true,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			},
			{
				employeeId: MGR_ROLE_ONLY,
				isManager: false,
				roleId: MANAGER_ROLE_ID,
				role: MANAGER_ROLE
			}
		]);
	});

	it('updateProjectInputTransformer ignores non-MANAGER roles and unloaded roleIds when preserving managers', () => {
		const transformed = updateProjectInputTransformer(
			{ members: [MEM_1] },
			{
				members: [
					{
						employeeId: LEAD_1,
						isManager: true,
						roleId: null,
						role: null
					},
					{
						employeeId: MGR_ROLE_ONLY,
						isManager: false,
						roleId: MANAGER_ROLE_ID,
						role: MANAGER_ROLE
					},
					{
						employeeId: ORDINARY_ROLE_MEM,
						isManager: false,
						roleId: EMPLOYEE_ROLE_ID,
						role: EMPLOYEE_ROLE
					},
					{
						employeeId: VIEWER_ROLE_MEM,
						isManager: false,
						roleId: VIEWER_ROLE_ID,
						role: VIEWER_ROLE
					},
					{
						employeeId: UNLOADED_ROLE_MEM,
						isManager: false,
						roleId: MANAGER_ROLE_ID
					}
				]
			} as any
		);

		expect(transformed.memberIds).toEqual([MEM_1]);
		expect(transformed.managerIds).toEqual([LEAD_1, MGR_ROLE_ONLY]);
	});

	it('sends all mapped fields on a full project update', async () => {
		const { service, puts } = setup();
		const start = new Date('2027-03-01T00:00:00.000Z');
		const end = new Date('2027-04-01T00:00:00.000Z');
		const archivedAt = new Date('2027-03-15T00:00:00.000Z');

		await service.update(PROJECT_ID, {
			name: 'Full Project',
			identifier: 'FULL',
			description: 'Full description',
			start_date: start,
			target_date: end,
			cover_image: 'https://example.com/full.png',
			network: 2,
			default_assignee: ASSIGNEE_2,
			members: [MEM_1, { member_id: MEM_2 }],
			project_lead: MEM_2,
			archived_at: archivedAt
		});

		expect(puts).toHaveLength(1);
		expect(puts[0].body).toMatchObject({
			name: 'Full Project',
			code: 'FULL',
			description: 'Full description',
			startDate: start.toISOString(),
			endDate: end.toISOString(),
			imageUrl: 'https://example.com/full.png',
			public: true,
			defaultAssigneeId: ASSIGNEE_2,
			memberIds: [MEM_1, MEM_2],
			managerIds: [MEM_2],
			archivedAt: archivedAt.toISOString(),
			isArchived: true
		});
		expect(puts[0].body).not.toHaveProperty('members');
		expect(puts[0].body).not.toHaveProperty('isTaskSizeEstimationEnabled');
	});

	it('skips PUT for empty or Plane-only payloads', async () => {
		const { service, puts, stored } = setup();

		const emptyResult = await service.update(PROJECT_ID, await parse({}));
		const planeOnlyResult = await service.update(
			PROJECT_ID,
			await parse({
				logo_props: {
					emoji: { value: '128640' },
					in_use: 'emoji'
				}
			})
		);

		expect(puts).toHaveLength(0);
		expect(stored.public).toBe(false);
		expect(emptyResult.network).toBe(0);
		expect(planeOnlyResult.network).toBe(0);
	});

	it('rejects without any PUT when getExternalProject fails or returns no project', async () => {
		const { service, puts, stored } = setup();
		const before = JSON.parse(JSON.stringify(stored));

		service.getExternalProject = jest
			.fn()
			.mockRejectedValue(new NotFoundException('Project not found'));

		await expect(
			service.update(
				PROJECT_ID,
				await parse({ name: 'Renamed', estimate: null } as any)
			)
		).rejects.toThrow(BadGatewayException);
		expect(puts).toHaveLength(0);
		expect(stored).toEqual(before);

		service.getExternalProject = jest.fn().mockResolvedValue(undefined);

		await expect(
			service.update(
				PROJECT_ID,
				await parse({ name: 'Renamed', estimate: null } as any)
			)
		).rejects.toThrow(BadGatewayException);
		expect(puts).toHaveLength(0);
		expect(stored).toEqual(before);
	});
});
