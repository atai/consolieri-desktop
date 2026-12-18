import { FormField, INPUT_CLASS } from './FormField'

interface RdpProfileFieldsProps {
  rdpPort: number
  onRdpPortChange: (port: number) => void
  rdpDomain: string
  onRdpDomainChange: (domain: string) => void
}

export function RdpProfileFields({
  rdpPort,
  onRdpPortChange,
  rdpDomain,
  onRdpDomainChange
}: RdpProfileFieldsProps): React.JSX.Element {
  return (
    <>
      <FormField label="RDP port">
        <input
          type="number"
          className={INPUT_CLASS}
          value={rdpPort}
          onChange={(e) => onRdpPortChange(Number(e.target.value))}
        />
      </FormField>
      <FormField label="RDP domain">
        <input
          className={INPUT_CLASS}
          value={rdpDomain}
          placeholder="Optional"
          onChange={(e) => onRdpDomainChange(e.target.value)}
          data-testid="rdp-domain-input"
        />
      </FormField>
    </>
  )
}
