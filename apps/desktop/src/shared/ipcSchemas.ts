/**
 * Zod schemas for IPC channel inputs.
 *
 * Used in register.ts via createHandler() to validate data crossing the
 * IPC boundary before it reaches repositories or services.
 */
import { MAX_COMMAND_HISTORY_LIMIT } from '@consoleri/core'
import { z } from 'zod'

// ── Primitives ────────────────────────────────────────────────────────────────

export const Id = z.string().min(1, 'id must be non-empty')
export const OptionalId = z.string().optional()
export const NonEmptyString = z.string().min(1)

// ── Enums ─────────────────────────────────────────────────────────────────────

export const ProtocolSchema = z.enum(['ssh', 'local_pty', 'rdp', 'vnc', 'wsl'])
export const AuthMethodSchema = z.enum(['password', 'key', 'none'])
export const OsTypeSchema = z.enum(['windows', 'linux', 'macos', 'unknown'])
export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])

// ── HostFilter ────────────────────────────────────────────────────────────────

export const HostFilterSchema = z
  .object({
    search: z.string().optional(),
    tags: z.array(z.string()).optional(),
    groupId: z.string().nullable().optional()
  })
  .default({})

// ── HostInput ─────────────────────────────────────────────────────────────────

export const HostInputObjectSchema = z.object({
  name: NonEmptyString,
  hostname: z.string().optional(),
  port: z.number().int().min(0).max(65535).optional(),
  osType: OsTypeSchema.optional(),
  kind: z.enum(['remote', 'local']).optional(),
  tags: z.array(z.string()).optional(),
  groupId: z.string().nullable().optional(),
  notes: z.string().optional(),
  defaultProfileId: z.string().nullable().optional(),
  uxProfileId: z.string().nullable().optional(),
  logVerbosity: z.enum(['quiet', 'info', 'verbose', 'trace']).optional(),
  relatedHostIds: z.array(z.string()).optional(),
  gatewayHostId: z.string().nullable().optional(),
  httpEndpoint: z.string().nullable().optional(),
  homeDir: z.string().nullable().optional()
})

export const HostInputSchema = HostInputObjectSchema.superRefine((val, ctx) => {
  if ((val.kind ?? 'remote') === 'remote' && !(val.hostname ?? '').trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Hostname is required',
      path: ['hostname']
    })
  }
})

export const HostSessionPresetPaneSchema = z.object({
  paneId: z.string().min(1),
  title: z.string(),
  protocol: ProtocolSchema,
  localShell: z.enum(['powershell', 'pwsh', 'cmd', 'bash', 'zsh', 'sh', 'wsl']).optional(),
  wslDistro: z.string().optional(),
  cwd: z.string().nullable().optional(),
  profileId: z.string().optional(),
  history: z.array(z.string()).max(MAX_COMMAND_HISTORY_LIMIT).optional()
})

export const HostSessionPresetInputSchema = z.object({
  layout: z.unknown(),
  panes: z.array(HostSessionPresetPaneSchema)
})

// ── ProfileInput ──────────────────────────────────────────────────────────────

export const ProfileInputSchema = z.object({
  name: NonEmptyString,
  protocol: ProtocolSchema,
  shell: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  authMethod: AuthMethodSchema.optional(),
  credentialRef: z.string().nullable().optional(),
  jumpHostId: z.string().nullable().optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
  password: z.string().optional(),
  privateKey: z.string().optional(),
  secretBackend: z.enum(['local', 'vault']).optional(),
  cloneFromProfileId: z.string().optional(),
  linkHostId: z.string().optional()
})

// ── UxProfileInput ────────────────────────────────────────────────────────────

export const UxProfileInputSchema = z
  .object({
    name: NonEmptyString,
    terminal: z.record(z.string(), z.unknown()).optional(),
    chrome: z.record(z.string(), z.unknown()).optional()
  })
  .passthrough()

// ── Credential ref ────────────────────────────────────────────────────────────

const CREDENTIAL_PREFIXES = ['profile:', 'keyfile:', 'vault:'] as const

export const CredentialRefSchema = z
  .string()
  .min(1, 'credential ref must be non-empty')
  .refine((ref) => CREDENTIAL_PREFIXES.some((prefix) => ref.startsWith(prefix)), {
    message: `credential ref must start with one of: ${CREDENTIAL_PREFIXES.join(', ')}`
  })

// ── Session snapshot ──────────────────────────────────────────────────────────

export const SessionSnapshotSchema = z.object({
  id: Id,
  hostId: z.string().nullable(),
  profileId: z.string().nullable(),
  protocol: ProtocolSchema,
  title: z.string(),
  cwd: z.string().nullable(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  scrollbackSerialized: z.string().nullable()
})

// ── WorkspaceState ────────────────────────────────────────────────────────────

const PaneBindingSchema = z.object({
  paneId: z.string(),
  sessionId: z.string().nullable(),
  protocol: ProtocolSchema,
  title: z.string(),
  connectRequest: z.record(z.string(), z.unknown())
})

const WorkspaceTabSchema = z.object({
  id: z.string().min(1),
  hostId: z.string().nullable(),
  title: z.string(),
  layout: z.unknown(),
  panes: z.array(PaneBindingSchema)
})

export const WorkspaceStateSchema = z.object({
  tabs: z.array(WorkspaceTabSchema),
  activeTabId: z.string().nullable()
})

// ── OpenSessionRequest ────────────────────────────────────────────────────────

export const OpenSessionRequestSchema = z.object({
  hostId: z.string().optional(),
  profileId: z.string().optional(),
  protocol: ProtocolSchema.optional(),
  title: z.string().optional(),
  localShell: z.enum(['powershell', 'pwsh', 'cmd', 'bash', 'zsh', 'sh', 'wsl']).optional(),
  wslDistro: z.string().optional(),
  cwd: z.string().optional(),
  command: z.string().optional(),
  paneId: z.string().optional(),
  histFile: z.string().optional(),
  history: z.array(z.string()).max(MAX_COMMAND_HISTORY_LIMIT).optional()
})

// ── DeployKeyRequest ──────────────────────────────────────────────────────────

export const DeployKeyRequestSchema = z.object({
  hostId: Id,
  profileId: z.string().optional(),
  keyPath: NonEmptyString,
  deployPassword: z.string().optional(),
  logId: z.string().optional(),
  openLog: z.boolean().optional()
})

// ── VaultSettingsUpdate ───────────────────────────────────────────────────────

export const VaultSettingsUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    url: z.string().optional(),
    authMethod: z.string().optional(),
    token: z.string().optional(),
    defaultKvMount: z.string().optional(),
    secretPathPrefix: z.string().optional(),
    tlsSkipVerify: z.boolean().optional(),
    appRoleRoleId: z.string().optional(),
    appRoleSecretId: z.string().optional(),
    defaultBackend: z.enum(['local', 'vault']).optional()
  })
  .passthrough()

// ── ReportInput ───────────────────────────────────────────────────────────────

export const ReportInputSchema = z
  .object({
    name: NonEmptyString,
    type: z.enum(['connectivity_test', 'inventory', 'custom_test']),
    config: z.record(z.string(), z.unknown()).optional()
  })
  .passthrough()

// ── SCP ───────────────────────────────────────────────────────────────────────

export const ScpDirectionSchema = z.enum(['upload', 'download'])

export const ScpTransferRequestSchema = z.object({
  hostId: Id,
  profileId: Id,
  direction: ScpDirectionSchema,
  sourcePath: NonEmptyString,
  destPath: NonEmptyString
})

export const ScpRecentEntrySchema = z.object({
  direction: ScpDirectionSchema,
  sourcePath: NonEmptyString,
  destPath: NonEmptyString
})

// ── Cloud sync ────────────────────────────────────────────────────────────────

export const CloudSyncSettingsUpdateSchema = z
  .object({
    enabled: z.boolean().optional()
  })
  .strict()

export const CloudImportRecoveryKeySchema = z.string().min(1, 'recovery key must be non-empty')
