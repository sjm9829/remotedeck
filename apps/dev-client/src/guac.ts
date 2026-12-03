// guacamole-common-js ships an ESM build whose only export is `default`
// (the Guacamole namespace object), while @types/guacamole-common-js models
// named exports. Re-export the runtime object typed as that namespace so the
// rest of the client can write `Guacamole.Client`, `Guacamole.Mouse`, …
// @ts-ignore -- runtime default export; the types declare named exports only.
import GuacamoleRuntime from 'guacamole-common-js';
import type * as GuacamoleTypes from 'guacamole-common-js';

export const Guacamole = GuacamoleRuntime as unknown as typeof GuacamoleTypes;
export type { GuacamoleTypes };
