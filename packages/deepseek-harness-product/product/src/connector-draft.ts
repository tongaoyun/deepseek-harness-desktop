/** Enterprise connector authorization and mutation receipts. */
import { z } from 'zod'
export { parseConnectorAuthorization, parseConnectorAuthorizationLaunch } from './connector-authorization.ts'
const id = z.string().regex(/^[a-z][a-z0-9-]{2,63}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)

/** Validate the Host's explicit reconnect result without treating partial failure as success. */
export const ConnectorRefreshResultSchema = z.object({ connectedIds: z.array(z.string().min(1)),
  unavailableIds: z.array(z.string().min(1)) }).strict()

/** Confirm deletion of a server resource identified independently of its historical versions. */
export const ExtensionRemovalResultSchema = z.object({ id, removed: z.literal(true) })
/** Confirm submission of the requested immutable resource version for shared review. */
export const ExtensionSubmissionResultSchema = z.object({ id, version, submitted: z.literal(true) })
