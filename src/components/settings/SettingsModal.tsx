import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cpu,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Sun,
  Trash2,
  Users,
} from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { useUiStore } from '@/stores/uiStore';
import { useConfirmStore } from '@/stores/confirmStore';
import { usePersonaStore } from '@/stores/personaStore';
import { providerRegistry } from '@/providers/registry';
import type { AccentSetting, ModelInfo, Persona, ThemeSetting } from '@/types';
import { cn } from '@/utils';
import { PERSONA_AVATARS, PersonaAvatar, personaAvatarSrc } from '@/components/personas/PersonaAvatar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from '@/components/ui/field';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// Radix Select has no empty value, so "use the chat model" gets a name.
const ACTIVE_MODEL = '__active__';

const TABS = [
  { value: 'general', label: 'General', icon: Settings },
  { value: 'models', label: 'Models', icon: Cpu },
  { value: 'personas', label: 'Personas', icon: Users },
  { value: 'privacy', label: 'Privacy', icon: Shield },
] as const;
type TabType = (typeof TABS)[number]['value'];

// Swatches show the light-theme accent, the color people know each one by.
const ACCENTS: { value: AccentSetting; label: string; swatch: string }[] = [
  { value: 'neel', label: 'Neel', swatch: '#33387f' },
  { value: 'peacock', label: 'Peacock', swatch: '#1e5c63' },
  { value: 'graphite', label: 'Graphite', swatch: '#2a2d33' },
];

const THEMES: { value: ThemeSetting; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

/** Context window stops: people pick a size, not a token count. */
const CONTEXT_STOPS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
const DEFAULT_CONTEXT = 32768;
const kTokens = (n: number) => `${Math.round(n / 1024)}K`;
const nearestStop = (n: number) =>
  CONTEXT_STOPS.reduce((best, s, i) => (Math.abs(s - n) < Math.abs(CONTEXT_STOPS[best] - n) ? i : best), 0);

function PanelTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-6 text-lg font-semibold text-foreground">{children}</h2>;
}

/** One setting: label and description on the left, the control on the right. */
function SettingField({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Field orientation="horizontal" className="items-center justify-between gap-8">
      <FieldContent>
        {id ? <FieldLabel htmlFor={id}>{title}</FieldLabel> : <FieldTitle>{title}</FieldTitle>}
        <FieldDescription>{description}</FieldDescription>
      </FieldContent>
      <div className="shrink-0">{children}</div>
    </Field>
  );
}

function GeneralPanel() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <>
      <PanelTitle>General</PanelTitle>
      <FieldSet>
        <FieldLegend variant="label">Appearance</FieldLegend>
        <FieldGroup>
          <SettingField title="Theme" description="Light paper, dark ink, or follow your computer.">
            <ToggleGroup
              type="single"
              variant="outline"
              value={settings.theme}
              onValueChange={(v) => v && updateSetting('theme', v as ThemeSetting)}
              aria-label="Theme"
            >
              {THEMES.map((t) => (
                <ToggleGroupItem key={t.value} value={t.value} className="gap-1.5 px-3">
                  <t.icon />
                  {t.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </SettingField>
          <FieldSeparator />
          <SettingField title="Accent" description="The color of buttons, links and the current place. Neel is Anukri's own.">
            <ToggleGroup
              type="single"
              variant="outline"
              value={settings.accent}
              onValueChange={(v) => v && updateSetting('accent', v as AccentSetting)}
              aria-label="Accent"
            >
              {ACCENTS.map((a) => (
                <ToggleGroupItem key={a.value} value={a.value} className="gap-2 px-3">
                  <span
                    className="size-3.5 rounded-full ring-1 ring-black/10 ring-inset dark:ring-white/30"
                    style={{ background: a.swatch }}
                  />
                  {a.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </SettingField>
          <FieldSeparator />
          <SettingField
            id="setting-graph-panel"
            title="Knowledge graph beside the chat"
            description="A small live view of how the ideas in a chat connect."
          >
            <Switch
              id="setting-graph-panel"
              checked={settings.show_graph_panel}
              onCheckedChange={(v) => updateSetting('show_graph_panel', v)}
            />
          </SettingField>
        </FieldGroup>
      </FieldSet>

      <FieldSeparator className="my-8" />

      <FieldSet>
        <FieldLegend variant="label">About</FieldLegend>
        <SettingField title="Version" description="The version of Anukri you are running.">
          <span className="font-mono text-sm text-muted-foreground">v0.1.0</span>
        </SettingField>
      </FieldSet>
    </>
  );
}

function ModelsPanel({ open }: { open: boolean }) {
  const { settings, updateSetting } = useSettingsStore();
  const { providers, activeModelId, setActiveModel, setIsConnected } = useProviderStore();
  const [status, setStatus] = useState<'checking' | 'connected' | 'disconnected'>('checking');
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [host, setHost] = useState(settings.ollama_host);

  useEffect(() => setHost(settings.ollama_host), [settings.ollama_host]);

  const load = useCallback(async () => {
    const provider = providers.find((p) => p.is_default) || providers[0];
    if (!provider) return;
    const ollama = providerRegistry.createOllama(provider.id, settings.ollama_host || provider.endpoint);
    setStatus('checking');
    setError(null);
    try {
      const health = await ollama.healthCheck();
      setIsConnected(health.connected);
      if (!health.connected) {
        setStatus('disconnected');
        setError(health.error || 'No answer from the server.');
        setModels([]);
        return;
      }
      const list = await ollama.listModels();
      setModels(list);
      setStatus('connected');
      if (!activeModelId && list.length > 0) setActiveModel(list[0].id);
    } catch (e) {
      setStatus('disconnected');
      setError(String(e));
    }
  }, [providers, settings.ollama_host, activeModelId, setActiveModel, setIsConnected]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const saveHost = () => {
    const h = host.trim();
    if (h && h !== settings.ollama_host) updateSetting('ollama_host', h);
  };

  const ctx = settings.ollama_num_ctx || DEFAULT_CONTEXT;
  const ctxIndex = nearestStop(ctx);

  // Keep a saved extraction model in the list even when the server lacks it.
  const extraction = [...models];
  if (settings.extraction_model && !models.some((m) => m.id === settings.extraction_model)) {
    extraction.push({
      id: settings.extraction_model,
      name: settings.extraction_model,
      displayName: settings.extraction_model,
      provider: 'Ollama',
      providerId: 'custom',
      isLocal: true,
    });
  }

  return (
    <>
      <PanelTitle>Models</PanelTitle>
      <FieldSet>
        <FieldLegend variant="label">Model server</FieldLegend>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="setting-ollama-host">Ollama address</FieldLabel>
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
              <Button variant="outline" onClick={load} disabled={status === 'checking'}>
                {status === 'checking' ? <Spinner /> : <RefreshCw />}
                Check
              </Button>
            </div>
            <FieldDescription>
              Your own computer, or a shared server with a GPU.{' '}
              {status === 'connected' && <span className="font-medium text-success">Connected.</span>}
            </FieldDescription>
          </Field>
          {status === 'disconnected' && (
            <Alert variant="destructive">
              <AlertTitle>Anukri cannot reach Ollama</AlertTitle>
              <AlertDescription>
                <p>Make sure Ollama is running at this address, then select Check.</p>
                {error && <p className="font-mono text-xs break-all">{error}</p>}
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </FieldSet>

      <FieldSeparator className="my-8" />

      <FieldSet>
        <FieldLegend variant="label">Installed models</FieldLegend>
        <FieldDescription>The default model starts every new chat. You can change it in any chat.</FieldDescription>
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
                  const isDefault = m.id === activeModelId;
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
                        {m.contextLength ? kTokens(m.contextLength) : '-'}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {isDefault ? (
                          <Badge variant="secondary">
                            <Check />
                            Default
                          </Badge>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => setActiveModel(m.id)}>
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
      </FieldSet>

      <FieldSeparator className="my-8" />

      <FieldSet>
        <FieldLegend variant="label">Memory</FieldLegend>
        <FieldGroup>
          <Field>
            <div className="flex items-baseline justify-between">
              <FieldLabel htmlFor="setting-context">Context window</FieldLabel>
              <span className="font-mono text-sm font-medium tabular-nums">{kTokens(CONTEXT_STOPS[ctxIndex])} tokens</span>
            </div>
            <FieldDescription>
              How much the model can read at once: your question, the passages from your documents, and the chat so far.
              More room helps with long documents, but needs more memory and slows the first word.
            </FieldDescription>
            <Slider
              id="setting-context"
              min={0}
              max={CONTEXT_STOPS.length - 1}
              step={1}
              value={[ctxIndex]}
              onValueChange={([i]) => updateSetting('ollama_num_ctx', CONTEXT_STOPS[i])}
              aria-label="Context window"
              aria-valuetext={`${kTokens(CONTEXT_STOPS[ctxIndex])} tokens`}
              className="mt-2"
            />
            {/* Each label is as wide as the thumb, so its center sits on its stop. */}
            <div aria-hidden className="flex justify-between font-mono text-xs text-muted-foreground tabular-nums">
              {CONTEXT_STOPS.map((s, i) => (
                <span key={s} className={cn('flex w-4 justify-center', i === ctxIndex && 'font-medium text-foreground')}>
                  {kTokens(s)}
                </span>
              ))}
            </div>
          </Field>
          <FieldSeparator />
          <SettingField
            id="setting-extraction-model"
            title="Helper model"
            description="Does the small jobs: summaries, file summaries, naming a chat, shortening a full memory note, and building the memory index. A small model is enough, and it keeps the chat model free."
          >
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
          </SettingField>
        </FieldGroup>
      </FieldSet>
    </>
  );
}

function PersonaEditor({ persona, onDone }: { persona: Persona | null; onDone: () => void }) {
  const { createPersona, updatePersona } = usePersonaStore();
  const [name, setName] = useState(persona?.name ?? '');
  const [description, setDescription] = useState(persona?.description ?? '');
  const [prompt, setPrompt] = useState(persona?.prompt ?? '');
  const [avatar, setAvatar] = useState(
    persona?.avatar ?? PERSONA_AVATARS[Math.floor(Math.random() * PERSONA_AVATARS.length)]
  );
  const valid = name.trim() && prompt.trim();

  const save = async () => {
    if (!valid) return;
    const data = { name: name.trim(), description: description.trim() || undefined, prompt: prompt.trim(), avatar };
    if (persona) {
      await updatePersona(persona.id, data);
    } else {
      const created = await createPersona(data.name, data.prompt, data.description);
      if (created.avatar !== avatar) await updatePersona(created.id, { avatar });
    }
    onDone();
  };

  return (
    <div className="flex flex-col">
      <div className="mb-6 flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" onClick={onDone} aria-label="Back to personas">
          <ArrowLeft />
        </Button>
        <h2 className="text-lg font-semibold text-foreground">{persona ? 'Edit persona' : 'New persona'}</h2>
      </div>

      <FieldGroup>
        <Field>
          <FieldLabel>Picture</FieldLabel>
          <ToggleGroup
            type="single"
            value={avatar}
            onValueChange={(v) => v && setAvatar(v)}
            spacing={2}
            className="flex-wrap"
            aria-label="Picture"
          >
            {PERSONA_AVATARS.map((a) => (
              <ToggleGroupItem
                key={a}
                value={a}
                aria-label={`Picture ${a.slice(1)}`}
                className="size-11 rounded-full p-0.5 data-[state=on]:bg-transparent data-[state=on]:ring-2 data-[state=on]:ring-primary"
              >
                <img src={personaAvatarSrc(a)} alt="" className="size-full rounded-full object-cover" />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-name">Name</FieldLabel>
          <Input
            id="persona-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Technical writer"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-desc">Description</FieldLabel>
          <Input
            id="persona-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Writes clear procedures from manuals"
          />
          <FieldDescription>Optional. Shown when you choose a persona.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-prompt">Instructions</FieldLabel>
          <Textarea
            id="persona-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="You write short, numbered steps. You cite the manual page for every step."
            className="h-48 resize-none font-mono"
          />
          <FieldDescription>How the model should behave in chats that use this persona.</FieldDescription>
        </Field>
      </FieldGroup>

      <div className="mt-6 flex justify-end gap-2 border-t pt-4">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={save} disabled={!valid}>
          Save
        </Button>
      </div>
    </div>
  );
}

function PersonasPanel() {
  const { settings, updateSetting } = useSettingsStore();
  const { personas, deletePersona } = usePersonaStore();
  const [editing, setEditing] = useState<Persona | null | undefined>(undefined);

  if (editing !== undefined) {
    return <PersonaEditor persona={editing} onDone={() => setEditing(undefined)} />;
  }

  const remove = async (p: Persona) => {
    const yes = await useConfirmStore.getState().confirm({
      title: `Delete ${p.name}?`,
      message: 'Chats that used this persona keep their messages.',
      kind: 'warning',
    });
    if (!yes) return;
    await deletePersona(p.id);
    if (settings.default_persona_id === p.id) updateSetting('default_persona_id', 'default-assistant');
  };

  return (
    <>
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-foreground">Personas</h2>
        <Button size="sm" onClick={() => setEditing(null)}>
          <Plus />
          New persona
        </Button>
      </div>

      <FieldGroup>
        <SettingField
          id="setting-default-persona"
          title="Default persona"
          description="Used by new chats outside a project. A project can choose its own."
        >
          <Select value={settings.default_persona_id || ''} onValueChange={(v) => updateSetting('default_persona_id', v)}>
            <SelectTrigger id="setting-default-persona" className="w-56">
              <SelectValue placeholder="Choose a persona" />
            </SelectTrigger>
            <SelectContent>
              {personas.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <PersonaAvatar name={p.name} avatar={p.avatar} size="sm" />
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingField>

        <ItemGroup className="gap-2">
          {personas.map((p) => (
            <Item key={p.id} variant="outline">
              <ItemMedia>
                <PersonaAvatar name={p.name} avatar={p.avatar} size="lg" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  {p.name}
                  {settings.default_persona_id === p.id && <Badge variant="secondary">Default</Badge>}
                </ItemTitle>
                {p.description && <ItemDescription>{p.description}</ItemDescription>}
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                  <Pencil />
                </Button>
                {p.id !== 'default-assistant' && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => remove(p)}
                    aria-label={`Delete ${p.name}`}
                    className="hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 />
                  </Button>
                )}
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      </FieldGroup>
    </>
  );
}

function PrivacyPanel() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <>
      <PanelTitle>Privacy</PanelTitle>
      <FieldGroup>
        <SettingField
          title="Where your data is"
          description="Chats, documents and settings are stored in a database on this computer only."
        >
          <Badge variant="outline">This computer</Badge>
        </SettingField>
        <FieldSeparator />
        <SettingField title="Usage data" description="Anukri sends no usage data or crash reports to anyone.">
          <Badge variant="outline">None</Badge>
        </SettingField>
        <FieldSeparator />
        <SettingField
          id="setting-auto-remember"
          title="Auto-remember"
          description="Let Anukri keep small notes about your preferences and ongoing work. You can read and delete them in Memories."
        >
          <Switch
            id="setting-auto-remember"
            checked={settings.auto_remember}
            onCheckedChange={(v) => updateSetting('auto_remember', v)}
          />
        </SettingField>
      </FieldGroup>
    </>
  );
}

export function SettingsModal() {
  const { settingsOpen, closeSettings } = useUiStore();
  const { personas, fetchPersonas } = usePersonaStore();
  const [activeTab, setActiveTab] = useState<TabType>('general');

  useEffect(() => {
    if (settingsOpen && personas.length === 0) fetchPersonas();
  }, [settingsOpen, personas.length, fetchPersonas]);

  return (
    <Dialog open={settingsOpen} onOpenChange={(open) => !open && closeSettings()}>
      <DialogContent className="flex h-[85vh] max-h-[760px] gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogDescription className="sr-only">Application settings</DialogDescription>
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as TabType)}
          orientation="vertical"
          className="flex w-full flex-row gap-0"
        >
          <div className="flex w-56 shrink-0 flex-col border-r bg-sidebar px-3 pt-6 pb-4">
            <DialogTitle className="mb-4 px-2 text-lg font-semibold">Settings</DialogTitle>
            <TabsList className="h-auto w-full flex-col items-stretch gap-0.5 bg-transparent p-0">
              {TABS.map((t) => (
                <TabsTrigger
                  key={t.value}
                  value={t.value}
                  className="h-8 flex-none justify-start gap-2.5 rounded-md border-0 px-2 text-sm font-normal text-sidebar-foreground shadow-none hover:bg-sidebar-accent data-[state=active]:bg-sidebar-accent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none"
                >
                  <t.icon />
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <p className="mt-auto px-2 text-xs leading-relaxed text-muted-foreground">
              Your chats and documents are stored on this computer.
            </p>
          </div>

          <div className="min-w-0 flex-1 overflow-y-auto px-10 py-8">
            <div className="max-w-2xl">
              <TabsContent value="general">
                <GeneralPanel />
              </TabsContent>
              <TabsContent value="models">
                <ModelsPanel open={settingsOpen && activeTab === 'models'} />
              </TabsContent>
              <TabsContent value="personas">
                <PersonasPanel />
              </TabsContent>
              <TabsContent value="privacy">
                <PrivacyPanel />
              </TabsContent>
            </div>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
