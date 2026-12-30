import InfoBox from '@/components/InfoBox';

interface SettingInfoProps {
  label: string;
  rows: readonly (readonly [term: string, text: string])[];
  /** Beside a label on one line, where the large touch target must not push things apart. */
  isFlat?: boolean;
}

/** What a setting does in detail, behind an icon beside its name. */
const SettingInfo = ({ label, rows, isFlat = false }: SettingInfoProps) => (
  <InfoBox label={label} className={isFlat ? 'pointer-coarse:-mx-2.5' : undefined}>
    <dl className="grid gap-2.5 [&_dd]:text-muted-foreground [&_dt]:font-medium">
      {rows.map(([term, text]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  </InfoBox>
);

export default SettingInfo;
