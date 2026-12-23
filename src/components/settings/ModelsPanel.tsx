import { useEffect, useState } from 'react';
import { Check, Cpu, RefreshCw } from '@/components/icons';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useModels } from '@/hooks/useModels';
import { useSettingsStore } from '@/stores/settingsStore';
import { cn } from '@/utils';
import { Setting, Settings } from './Setting';

// Radix Select has no empty value, so "use the chat model" gets a name.
const ACTIVE_MODEL = '__active__';

/** Context window stops: people pick a size, not a token count. */
const CONTEXT_STOPS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
const DEFAULT_CONTEXT = 32768;
const kTokens = (n: number) => `${Math.round(n / 1024)}K`;
const nearestStop = (n: number) =>
  CONTEXT_STOPS.reduce((best, s, i) => (Math.abs(s - n) < Math.abs(CONTEXT_STOPS[best] - n) ? i : best), 0);

export function ModelsPanel() {
  const { settings, updateSetting } = useSettingsStore();
  const { models, modelsLoading, modelsError, setActiveModel, reload } = useModels();
  const status = modelsLoading ? 'checking' : modelsError ? 'disconnected' : 'connected';
  const [host, setHost] = useState(settings.ollama_host);

  useEffect(() => setHost(settings.ollama_host), [settings.ollama_host]);

  const defaultId = models.find((m) => m.id === settings.default_model)?.id ?? models[0]?.id;
  const makeDefault = (id: string) => {
    void updateSetting('default_model', id);
    setActiveModel(id);
  };

  const saveHost = () => {
    const h = host.trim();
    if (h && h !== settings.ollama_host) updateSetting('ollama_host', h);
  };

  const ctx = settings.ollama_num_ctx || DEFAULT_CONTEXT;
  const ctxIndex = nearestStop(ctx);

  // Keep a saved extraction model in the list even when the server lacks it.
  const extraction: { id: string; name: string }[] = [...models];
  if (settings.extraction_model && !models.some((m) => m.id === settings.extraction_model)) {
    extraction.push({
      id: settings.extraction_model,
      name: `${settings.extraction_model} (not installed)`,
    });
  }

  return (
    <Settings>
      <Setting
        id="server"
        control="setting-ollama-host"
        below
        extra={
          status === 'connected' && (
            <span className="flex items-center gap-1 text-xs font-medium text-success">
              <Check className="size-3.5" />
              Connected
            </span>
          )
        }
      >
        <div className="flex items-center gap-2">
          <Input
            id="setting-ollama-host"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onBlur={saveHost}
            onKeyDown={(e) => e.key === 'Enter' && saveHost()}
            spellCheck={false}
            className="font-mono"
          />
          <Button variant="outline" onClick={() => void reload()} disabled={status === 'checking'}>
            {status === 'checking' ? <Spinner /> : <RefreshCw />}
            Check
          </Button>
        </div>
        {status === 'disconnected' && (
          <Alert variant="destructive" className="mt-3">
            <AlertTitle>Anukri cannot reach Ollama</AlertTitle>
            <AlertDescription>
              <p>Make sure Ollama is running at this address, then select Check.</p>
              {modelsError && <p className="font-mono text-xs break-all">{modelsError}</p>}
            </AlertDescription>
          </Alert>
        )}
      </Setting>

      <Setting id="installed" below>
        {status === 'connected' && models.length === 0 ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Cpu />
              </EmptyMedia>
              <EmptyTitle>No models yet</EmptyTitle>
              <EmptyDescription>
                Pull one with <code className="font-mono">ollama pull qwen3:8b</code>, then select Check.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Name</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead className="text-right">Context</TableHead>
                  <TableHead className="w-32 pr-4 text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {status === 'checking' && models.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                      <Spinner className="mr-2 inline" />
                      Looking for models
                    </TableCell>
                  </TableRow>
                )}
                {models.map((m) => {
                  const isDefault = m.id === defaultId;
                  return (
                    <TableRow key={m.id} data-state={isDefault ? 'selected' : undefined}>
                      <TableCell className="pl-4">
                        <div className="font-mono font-medium">{m.name}</div>
                        {m.vendor && <div className="text-xs text-muted-foreground">{m.vendor}</div>}
                      </TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                        {m.size || '-'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                        {/* What this app gives it, then what it could take. One
                            number alone read as the room it really has (T9.46). */}
                        {m.contextLength
                          ? m.contextLength > ctx
                            ? `${kTokens(ctx)} of ${kTokens(m.contextLength)}`
                            : kTokens(m.contextLength)
                          : '-'}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {isDefault ? (
                          <Badge variant="secondary">
                            <Check />
                            Default
                          </Badge>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => makeDefault(m.id)}>
                            Make default
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Setting>

      <Setting
        id="context"
        below
        extra={<span className="font-mono text-sm font-medium tabular-nums">{kTokens(CONTEXT_STOPS[ctxIndex])} tokens</span>}
      >
        <Slider
          id="setting-context"
          min={0}
          max={CONTEXT_STOPS.length - 1}
          step={1}
          value={[ctxIndex]}
          onValueChange={([i]) => updateSetting('ollama_num_ctx', CONTEXT_STOPS[i])}
          aria-label="Context window"
          aria-valuetext={`${kTokens(CONTEXT_STOPS[ctxIndex])} tokens`}
        />
        {/* Each label is as wide as the thumb, so its center sits on its stop. */}
        <div aria-hidden className="mt-3 flex justify-between font-mono text-xs text-muted-foreground tabular-nums">
          {CONTEXT_STOPS.map((s, i) => (
            <span key={s} className={cn('flex w-4 justify-center', i === ctxIndex && 'font-medium text-foreground')}>
              {kTokens(s)}
            </span>
          ))}
        </div>
      </Setting>

      <Setting id="helper" control="setting-extraction-model">
        <Select
          value={settings.extraction_model || ACTIVE_MODEL}
          onValueChange={(v) => updateSetting('extraction_model', v === ACTIVE_MODEL ? '' : v)}
        >
          <SelectTrigger id="setting-extraction-model" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ACTIVE_MODEL}>Same as the chat</SelectItem>
            <SelectGroup>
              <SelectLabel>Installed</SelectLabel>
              {extraction.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Setting>
    </Settings>
  );
}
