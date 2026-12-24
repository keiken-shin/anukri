import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AlertCircle, Check, ChevronRight, ExternalLink } from '@/components/icons';
import { greet, greetingOf } from '@/components/chat/startPage';
import { GetModel } from '@/components/models/GetModel';
import { AccentPicker, ThemePicker } from '@/components/settings/AppearancePanel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { loadModels } from '@/hooks/useModels';
import { isHere, useServers } from '@/hooks/useServers';
import { useModelStore } from '@/stores/modelStore';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useVoiceStore } from '@/stores/voiceStore';
import { inSize } from '@/utils';
import { bestModel, fits } from './fits';
import { ElsewhereRow, OtherServer } from './OtherServer';

function Title({ children }: { children: ReactNode }) {
  return <h1 tabIndex={-1}>{children}</h1>;
}
function Lead({ children }: { children: ReactNode }) {
  return <p className="lead">{children}</p>;
}
const useName = () => useSettingsStore((s) => s.settings.user_name);

export function NamePage({ onType }: { onType: (length: number) => void }) {
  const update = useSettingsStore((s) => s.updateSetting);
  const [name, setName] = useState(useName());
  return (
    <>
      <Title>{name.trim() ? `Hello, ${name.trim()}.` : 'Hello. Good to meet you.'}</Title>
      <Lead>Anukri is a quiet place to read, think and write. What you do here stays on this computer.</Lead>
      <Input
        data-first
        value={name}
        maxLength={40}
        onChange={(e) => {
          setName(e.target.value);
          onType(e.target.value.length);
          update('user_name', e.target.value.trim()).catch(console.error);
        }}
        placeholder="What should Anukri call you?"
        aria-label="What should Anukri call you?"
        autoComplete="off"
        spellCheck={false}
        className="h-11 rounded-[11px] bg-card px-4 text-[15px]"
      />
    </>
  );
}

export function LookPage() {
  return (
    <>
      <Title>{greet('Day or night{}?', useName())}</Title>
      <Lead>Pick the light and the ink. You can change them at any time.</Lead>
      <div className="mb-4">
        <ThemePicker />
      </div>
      <AccentPicker />
    </>
  );
}

/** The models that are here, or how to get the first one. */
export function ModelPage() {
  const { models, modelsError, modelsLoading, server, setActiveModel } = useProviderStore();
  const others = useServers(undefined, 4000);
  const { settings, updateSetting } = useSettingsStore();
  const { advice, advise } = useModelStore();
  const [elsewhere, setElsewhere] = useState(false);
  const graphics = advice?.graphics ?? 0;
  const ready = models.length > 0;
  const chosen = models.find((m) => m.id === settings.default_model)?.id ?? bestModel(models, graphics)?.id;

  // It notices by itself when Ollama starts, or a model arrives.
  useEffect(() => {
    if (ready) return;
    void loadModels();
    const again = setInterval(() => void loadModels(), 2500);
    return () => clearInterval(again);
  }, [ready]);
  useEffect(() => void advise(), [advise, modelsError, settings.ollama_host]);

  // What shows as chosen is what the first chat uses.
  useEffect(() => {
    if (!advice || !chosen) return;
    setActiveModel(chosen);
    if (chosen !== settings.default_model) updateSetting('default_model', chosen).catch(console.error);
  }, [advice, chosen, settings.default_model, setActiveModel, updateSetting]);

  // Another program for models runs here already. Nothing has to be installed.
  const theirs = others.map((s) => (
    <button key={s.at} type="button" className="row" onClick={() => void updateSetting('ollama_host', s.at).then(loadModels).then(() => setElsewhere(false))}>
      <div>
        {s.name === 'Model server' ? 'A model server' : s.name}
        <small>It runs at {s.at.replace('http://', '')}.</small>
      </div>
      <ChevronRight className="size-4 text-muted-foreground" />
    </button>
  ));

  if (elsewhere) return <OtherServer onDone={() => setElsewhere(false)}>{theirs}</OtherServer>;
  const row = <ElsewhereRow again={ready && !isHere(settings.ollama_host)} onClick={() => setElsewhere(true)} />;

  if (ready)
    return (
      <>
        <Title>Choose what Anukri thinks with.</Title>
        <Lead>
          {models.length === 1 ? 'This model is ready for you' : 'These models are ready for you'}
          {isHere(settings.ollama_host) ? '.' : `, at ${settings.ollama_host.replace(/^https?:\/\//, '')}.`}
        </Lead>
        <div role="radiogroup" aria-label="Model" className="-m-1 flex max-h-[min(224px,30vh)] flex-col gap-2 overflow-y-auto p-1">
          {models.map((m) => {
            const good = fits(m, graphics);
            return (
              <button key={m.id} type="button" role="radio" aria-checked={m.id === chosen} className="row" onClick={() => void updateSetting('default_model', m.id)}>
                <div>
                  <span className="block truncate">{m.name}</span>
                  <small>
                    {m.size}
                    {good === false && '. More than your graphics card holds, so it is slow.'}
                  </small>
                </div>
                {good && <Badge variant="outline">Fits well</Badge>}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-col gap-2">
          <GetModel have className="rounded-[11px] px-3.5" />
          {row}
        </div>
      </>
    );

  // The first look takes a moment.
  if (!modelsError && modelsLoading && !advice)
    return (
      <>
        <Title>Choose what Anukri thinks with.</Title>
        <Lead>
          <Spinner className="mr-2 inline" />
          Looking for your models.
        </Lead>
      </>
    );

  if (modelsError && others.length > 0)
    return (
      <>
        <Title>What should run your models?</Title>
        <Lead>Anukri found {others.length === 1 ? 'this' : 'these'} on your computer.</Lead>
        <div className="flex flex-col gap-2">
          {theirs}
          {row}
        </div>
      </>
    );

  const here = !modelsError;
  return (
    <>
      <Title>{here ? 'Now a model to think with.' : 'One thing is missing.'}</Title>
      <Lead>Anukri needs a program that runs models. Ollama is a free one, for your own computer.</Lead>
      <div className="flex flex-col gap-2">
        {here ? (
          <div className="row">
            <div>1. {server.name === 'Model server' ? 'Your model server' : server.name} is here</div>
            <Check className="size-4 text-success" />
          </div>
        ) : (
          <button type="button" className="row" onClick={() => void invoke('open_link', { url: 'https://ollama.com/download' })}>
            <div>
              1. Get Ollama
              <small>Opens ollama.com in your browser. Install it, then come back. Anukri notices.</small>
            </div>
            <ExternalLink className="size-4 text-muted-foreground" />
          </button>
        )}
        <GetModel have={false} step="2. " disabled={!here} className="rounded-[11px] px-3.5" />
        {/* Ollama is here without a model, and another program has one. */}
        {theirs}
        {row}
      </div>
    </>
  );
}

export function HelpPage() {
  const { settings, updateSetting } = useSettingsStore();
  const { pack, error, refresh, get, stop } = useVoiceStore();
  useEffect(() => void refresh(), [refresh]);
  return (
    <>
      <Title>How should Anukri help?</Title>
      <Lead>All of this is up to you, now and later.</Lead>
      <div className="flex flex-col gap-2">
        <label className="row">
          <div>
            Take notes as you chat
            <small>Anukri remembers what matters to you. You can undo each note.</small>
          </div>
          <Switch checked={settings.auto_remember} onCheckedChange={(v) => void updateSetting('auto_remember', v)} />
        </label>
        {pack?.supported && (
          <label className="row">
            <div>
              Talk instead of type
              <small className="tabular-nums" role={pack.getting ? 'status' : undefined}>
                {pack.ready
                  ? 'The voice pack is here. Click the microphone in a chat.'
                  : pack.getting
                    ? `${inSize(pack.got)} of ${inSize(pack.size)}. You can go on, it comes in meanwhile.`
                    : `Gets the voice pack, ${inSize(pack.size - pack.got)}, while you go on.`}
              </small>
            </div>
            <Switch checked={pack.ready || pack.getting} disabled={pack.ready} onCheckedChange={(on) => void (on ? get() : stop())} />
          </label>
        )}
        {error && !pack?.getting && !pack?.ready && (
          <Alert variant="destructive" className="py-2.5">
            <AlertCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </>
  );
}

export function LastPage() {
  const name = useName();
  const line = useMemo(() => greetingOf(new Date().getHours()), []);
  const { coming } = useModelStore();
  const none = useProviderStore((s) => s.models.length === 0);
  return (
    <>
      <Title>{greet(line, name)}</Title>
      <Lead>
        {none
          ? coming
            ? 'Anukri is awake. Its model is still on the way, and Anukri tells you when it is here. Look around until then.'
            : 'Anukri is awake. It still needs a model before it can answer. You find that in Settings, under Models.'
          : 'Anukri is awake. What is the first thing on your mind?'}
      </Lead>
    </>
  );
}

/** The buttons under a page. */
export function Steps({ page, count, onBack }: { page: number; count: number; onBack: () => void }) {
  return (
    <nav aria-label="Setup">
      <Button type="submit" size="lg" className="min-w-26 rounded-[11px]">
        {page === count - 1 ? 'Begin' : 'Next'}
      </Button>
      {page > 0 && (
        <Button type="button" variant="ghost" size="lg" className="rounded-[11px] text-muted-foreground" onClick={onBack}>
          Back
        </Button>
      )}
      <span className="steps" role="img" aria-label={`Step ${page + 1} of ${count}`}>
        {Array.from({ length: count }, (_, i) => (
          <i key={i} className={i <= page ? 'on' : undefined} />
        ))}
      </span>
    </nav>
  );
}
