import { useRef, useState, type DragEvent } from 'react';
import { FileSpreadsheet, UploadCloud, X } from 'lucide-react';
import { Button, IconButton, cn } from '@ias/ui';
import { useAppT } from '../i18n';

export interface PickedCsv {
  name: string;
  size: number;
  text: string;
}

/** Drop zone / file button for .csv files (read as UTF-8 text in the browser). */
export function CsvPicker({
  value,
  onChange,
  maxBytes,
  label,
}: {
  value: PickedCsv | null;
  onChange: (file: PickedCsv | null) => void;
  maxBytes: number;
  label: string;
}) {
  const t = useAppT();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const take = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (file.size > maxBytes) {
      setError(t('common.fileTooLarge'));
      return;
    }
    onChange({ name: file.name, size: file.size, text: await file.text() });
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void take(event.dataTransfer.files[0]);
  };

  if (value)
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2/50 p-4">
        <span className="grid size-11 place-items-center rounded-[12px] bg-success/14 text-success">
          <FileSpreadsheet aria-hidden className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{value.name}</div>
          <div className="text-caption text-subtle tabular-nums">{(value.size / 1024).toFixed(1)} KB</div>
        </div>
        <IconButton label={t('common.remove')} icon={X} variant="ghost" onClick={() => onChange(null)} />
      </div>
    );

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
          dragging ? 'border-primary bg-primary/8' : 'border-border-strong/60 bg-surface-2/30',
        )}
      >
        <span className="grid size-14 place-items-center rounded-full bg-primary/12 text-primary">
          <UploadCloud aria-hidden className="size-7" />
        </span>
        <div>
          <Button variant="secondary" onClick={() => input.current?.click()}>
            {t('common.chooseFile')}
          </Button>
          <p className="mt-2 hidden text-caption text-subtle sm:block">{t('common.dropFile')}</p>
        </div>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label={label}
          className="sr-only"
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
