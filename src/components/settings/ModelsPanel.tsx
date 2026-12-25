import { useEffect, useState } from 'react';
import { Check, RefreshCw } from '@/components/icons';
import { GetModel } from '@/components/models/GetModel';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useModels } from '@/hooks/useModels';
import { findServers, useServers } from '@/hooks/useServers';
import { useModelStore } from '@/stores/modelStore';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { cn } from '@/utils';
import { OwnEngine } from './OwnEngine';
import { ServerKey } from './ServerKey';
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
  const [seeking, setSeeking] = useState(false);
  const status = modelsLoading || seeking ? 'checking' : modelsError ? 'disconnected' : 'connected';
  const server = useProviderStore((s) => s.server);
  const others = useServers(status);
  const [host, setHost] = useState(settings.ollama_host);

  useEffect(() => setHost(settings.ollama_host), [settings.ollama_host]);

  const defaultId = models.find((m) => m.id === settings.default_model)?.id ?? models[0]?.id;
  const makeDefault = (id: string) => {
    void updateSetting('default_model', id);
    setActiveModel(id);
  };

  const saveHost = async () => {
    const typed = host.trim();
    let h = !typed || /^https?:\/\//i.test(typed) ? typed : `http://${typed}`;
    if (!h || h === settings.ollama_host || seeking) return;
    // Without a port, the usual ones are tried.
    if (!/^https:|:\d+(\/|$)/i.test(h)) {
      setSeeking(true);
      h = (await findServers(h).catch(() => []))[0]?.at ?? h;
      setSeeking(false);
    }
    void updateSetting('ollama_host', h);
  };

  const ctx = settings.ollama_num_ctx || DEFAULT_CONTEXT;
  const ctxIndex = nearestStop(ctx);
  const ours = server.takesRoom;
  const own = useModelStore((s) => s.engine?.at) === settings.ollama_host;
  const given = models.find((m) => m.id === defaultId)?.contextLength;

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
      <OwnEngine />

      <Setting
        id="server"
        control="setting-ollama-host"
        below
        extra={
          status === 'connected' && (
            <span className="flex items-center gap-1 text-xs font-medium text-success">
              <Check className="size-3.5" />
              Connected to {server.name === 'Model server' ? 'your server' : server.name}
            </span>
          )
        }
      >
        <div className="flex items-center gap-2">
          <Input
            id="setting-ollama-host"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onBlur={() => void saveHost()}
            onKeyDown={(e) => e.key === 'Enter' && void saveHost()}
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
            <AlertTitle>{server.wantsKey ? 'This server asks for a key' : 'Anukri cannot reach your models'}</AlertTitle>
            <AlertDescription>
              <p>
                {server.wantsKey
                  ? 'It has none from Anukri, or it does not take the one it got. Set it below.'
                  : own
                    ? "Anukri's own engine does not answer. Select Check to start it again."
                    : 'Make sure the program that runs them is on at this address, then select Check.'}
              </p>
              {modelsError && !server.wantsKey && <p className="font-mono text-xs break-all">{modelsError}</p>}
            </AlertDescription>
          </Alert>
        )}
        {others.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Also on this computer:
            {others.map((s) => (
              <Button key={s.at} variant="outline" size="sm" title={s.at} onClick={() => updateSetting('ollama_host', s.at)}>
                Use {s.name === 'Model server' ? s.at.replace('http://', '') : s.name}
              </Button>
            ))}
          </div>
        )}
      </Setting>

      {/* Anukri has the key of its own engine, and nobody else needs it. */}
      {!own && <ServerKey host={settings.ollama_host} onChange={reload} />}

      <Setting id="installed" below>
        {status === 'connected' && models.length === 0 ? (
          <GetModel have={false} className="p-4" />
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
                {status === 'disconnected' && (
                  <TableRow>
                    <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                      Your models show here when the server answers.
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
                          ? ours && m.contextLength > ctx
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
        {models.length > 0 && <GetModel have className="mt-3" />}
      </Setting>

      <Setting
        id="context"
        below
        extra={
          (ours || given) && (
            <span className="font-mono text-sm font-medium tabular-nums">{kTokens(ours ? CONTEXT_STOPS[ctxIndex] : Math.min(given!, ctx))} tokens</span>
          )
        }
      >
        {!ours && (
          <p className="mb-4 max-w-lg text-sm leading-relaxed text-muted-foreground">
            {own ? "Anukri's engine gives each model 32K." : 'Your server decides how much room a model has.'} Anukri uses that room, up to the number you choose here.
            {given && given < 16384 ? ' It has little room now. Give the model 16K or more there, or long chats and documents do not fit.' : ''}
          </p>
        )}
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
