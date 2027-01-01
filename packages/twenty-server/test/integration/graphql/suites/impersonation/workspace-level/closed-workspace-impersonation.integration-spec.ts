import { impersonate } from 'test/integration/graphql/utils/impersonate.util';

import { SEED_APPLE_WORKSPACE_ID } from 'src/engine/workspace-manager/dev-seeder/core/constants/seeder-workspaces.constant';
import { USER_DATA_SEED_IDS } from 'src/engine/workspace-manager/dev-seeder/core/utils/seed-users.util';

// Jane holds the Apple admin role, so she has the IMPERSONATE permission, and Scott is a regular member: natively allowed,
// closed by Veridian (01/01/2027).
describe('Workspace-level impersonation - closed (integration)', () => {
  it('refuses a workspace admin who impersonates a member', async () => {
    const { data, errors } = await impersonate({
      userId: USER_DATA_SEED_IDS.SCOTT,
      workspaceId: SEED_APPLE_WORKSPACE_ID,
      accessToken: APPLE_JANE_ADMIN_ACCESS_TOKEN,
      expectToFail: true,
    });

    expect(data?.impersonate).toBeFalsy();
    expect(errors?.[0].message).toBe('Impersonation not allowed');
  });
});
