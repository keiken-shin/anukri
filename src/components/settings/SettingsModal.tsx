import React, { useEffect, useState } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { useUiStore } from '@/stores/uiStore';
import { useConfirmStore } from '@/stores/confirmStore';
import { providerRegistry } from '@/providers/registry';
import { usePersonaStore } from '@/stores/personaStore';
import type { AccentSetting, ModelInfo, ThemeSetting } from '@/types';
import { cn } from '@/utils';
import { ArrowLeft, Shield, Cpu, Settings, Users, Plus, Trash2, Pencil, Check } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// Radix Select has no empty value, so "use the active model" gets a name.
const ACTIVE_MODEL = '__active__';

function SettingSection({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      {label && <h3 className="section-label mb-2">{label}</h3>}
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

/** One row: a label and description on the left, the control on the right. */
function SettingRow({
  htmlFor,
  title,
  description,
  disabled,
  children,
}: {
  htmlFor?: string;
  title: string;
  description: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-8 py-4">
      <div className={cn('min-w-0 flex-1', disabled && 'opacity-50')}>
        <Label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-foreground">
          {title}
        </Label>
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-6 text-lg font-semibold text-foreground">{children}</h2>;
}

const TABS = [
  { value: 'general', label: 'General', icon: Settings },
  { value: 'privacy', label: 'Privacy', icon: Shield },
  { value: 'providers', label: 'Providers', icon: Cpu },
  { value: 'personas', label: 'Personas', icon: Users },
] as const;

type TabType = (typeof TABS)[number]['value'];

// Swatches show the light-theme accent, the color people know each one by.
const ACCENTS: { value: AccentSetting; label: string; swatch: string }[] = [
  { value: 'neel', label: 'Neel', swatch: '#33387f' },
  { value: 'peacock', label: 'Peacock', swatch: '#1e5c63' },
  { value: 'graphite', label: 'Graphite', swatch: '#2a2d33' },
];

export function SettingsModal() {
  const { settingsOpen, closeSettings } = useUiStore();
  const { settings, updateSetting } = useSettingsStore();
  const { providers, setIsConnected } = useProviderStore();
  const { personas, fetchPersonas, createPersona, updatePersona, deletePersona } = usePersonaStore();
  const [activeTab, setActiveTab] = useState<TabType>('general');
  const [connectionStatus, setConnectionStatus] = useState<'unknown' | 'connected' | 'disconnected'>('unknown');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);

  // Persona editor state
  const [isEditingPersona, setIsEditingPersona] = useState(false);
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [editPersonaName, setEditPersonaName] = useState('');
  const [editPersonaDesc, setEditPersonaDesc] = useState('');
  const [editPersonaPrompt, setEditPersonaPrompt] = useState('');

  const startEditPersona = (p?: typeof personas[0]) => {
    setIsEditingPersona(true);
    if (p) {
      setEditingPersonaId(p.id);
      setEditPersonaName(p.name);
      setEditPersonaDesc(p.description || '');
      setEditPersonaPrompt(p.prompt);
    } else {
      setEditingPersonaId(null);
      setEditPersonaName('');
      setEditPersonaDesc('');
      setEditPersonaPrompt('');
    }
  };

  const cancelEditPersona = () => {
    setIsEditingPersona(false);
    setEditingPersonaId(null);
  };

  const savePersona = async () => {
    if (!editPersonaName.trim() || !editPersonaPrompt.trim()) return;
    if (editingPersonaId) {
      await updatePersona(editingPersonaId, {
        name: editPersonaName.trim(),
        description: editPersonaDesc.trim() || undefined,
        prompt: editPersonaPrompt.trim(),
      });
    } else {
      await createPersona(
        editPersonaName.trim(),
        editPersonaPrompt.trim(),
        editPersonaDesc.trim() || undefined
      );
    }
    cancelEditPersona();
  };

  const removePersona = async (id: string) => {
    const yes = await useConfirmStore.getState().confirm({
      title: 'Delete Persona',
      message: 'Delete this persona? Chats that used it keep their messages.',
      kind: 'warning',
    });
    if (!yes) return;
    deletePersona(id);
    if (settings.default_persona_id === id) {
      updateSetting('default_persona_id', 'default-assistant');
    }
  };

  const testConnection = async () => {
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;
    const provider = providerRegistry.createOllama(defaultProvider.id, settings.ollama_host);

    setConnectionStatus('unknown');
    setConnectionError(null);

    const result = await provider.healthCheck();
    setConnectionStatus(result.connected ? 'connected' : 'disconnected');
    setIsConnected(result.connected);
    if (!result.connected) {
      setConnectionError(result.error || 'Unknown error');
      console.error('Ollama connection error:', result.error);
    }
  };

  useEffect(() => {
    if (providers.length > 0 && settingsOpen && activeTab === 'providers') {
      testConnection();
    }
  }, [providers, settings.ollama_host, settingsOpen, activeTab]);

  useEffect(() => {
    if (settingsOpen && personas.length === 0) {
      fetchPersonas();
    }
  }, [settingsOpen, personas.length, fetchPersonas]);

  useEffect(() => {
    const loadModels = async () => {
      const defaultProvider = providers.find((p) => p.is_default) || providers[0];
      if (!defaultProvider) return;

      const endpoint = settings.ollama_host || defaultProvider.endpoint;
      const provider = providerRegistry.createOllama(defaultProvider.id, endpoint);

      try {
        const health = await provider.healthCheck();
        if (health.connected) {
          setModels(await provider.listModels());
        }
      } catch (e) {
        console.error('Failed to load models for settings:', e);
      }
    };

    if (providers.length > 0 && settingsOpen) {
      loadModels();
    }
  }, [providers, settings.ollama_host, settingsOpen]);

  // Group display models by provider
  const displayModels = [...models];
  if (settings.extraction_model && !models.some((m) => m.id === settings.extraction_model)) {
    displayModels.push({
      id: settings.extraction_model,
      name: settings.extraction_model,
      displayName: settings.extraction_model,
      provider: 'Ollama',
      providerId: 'custom',
      isLocal: true,
    });
  }

  const groupedModels = displayModels.reduce<Record<string, ModelInfo[]>>((acc, model) => {
    const provider = model.provider || 'Ollama';
    (acc[provider] ||= []).push(model);
    return acc;
  }, {});

  return (
    <Dialog open={settingsOpen} onOpenChange={(open) => !open && closeSettings()}>
      <DialogContent className="flex h-[85vh] max-h-[720px] gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogDescription className="sr-only">Application settings</DialogDescription>
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as TabType)}
          orientation="vertical"
          className="flex w-full flex-row gap-0"
        >
          {/* Navigation */}
          <div className="flex w-56 shrink-0 flex-col border-r border-border bg-sidebar px-3 pt-6 pb-4">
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

          {/* Content */}
          <div className="min-w-0 flex-1 overflow-y-auto px-10 py-8">
            <div className="max-w-2xl">
              <TabsContent value="general">
                <PanelTitle>General</PanelTitle>
                <SettingSection label="Workspace">
                  <SettingRow
                    htmlFor="setting-graph-panel"
                    title="Show knowledge graph panel"
                    description="A small live view of how your ideas connect, on the right side of the conversation."
                  >
                    <Switch
                      id="setting-graph-panel"
                      checked={settings.show_graph_panel}
                      onCheckedChange={(v) => updateSetting('show_graph_panel', v)}
                    />
                  </SettingRow>
                  <SettingRow
                    htmlFor="setting-theme"
                    title="Theme"
                    description="Light paper, dark ink, or follow your computer's setting."
                  >
                    <Select
                      value={settings.theme}
                      onValueChange={(v) => updateSetting('theme', v as ThemeSetting)}
                    >
                      <SelectTrigger id="setting-theme" className="w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="system">System</SelectItem>
                        <SelectItem value="light">Light</SelectItem>
                        <SelectItem value="dark">Dark</SelectItem>
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  <SettingRow
                    title="Accent"
                    description="The color of buttons, links and the current place. Neel is Anukri's own."
                  >
                    <div role="radiogroup" aria-label="Accent" className="flex gap-2">
                      {ACCENTS.map((a) => {
                        const on = settings.accent === a.value;
                        return (
                          <button
                            key={a.value}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            title={a.label}
                            onClick={() => updateSetting('accent', a.value)}
                            className={cn(
                              'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-colors',
                              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              on ? 'border-primary bg-accent font-medium' : 'border-border hover:bg-accent',
                            )}
                          >
                            <span className="size-3.5 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/30" style={{ background: a.swatch }} />
                            {a.label}
                          </button>
                        );
                      })}
                    </div>
                  </SettingRow>
                </SettingSection>

                <SettingSection label="About">
                  <SettingRow title="Version" description="The version of Anukri you are running.">
                    <span className="font-mono text-sm text-muted-foreground">v0.1.0</span>
                  </SettingRow>
                </SettingSection>
              </TabsContent>

              <TabsContent value="privacy">
                <PanelTitle>Privacy</PanelTitle>
                <SettingSection>
                  <SettingRow
                    htmlFor="setting-telemetry"
                    title="Anonymous telemetry"
                    description="Anukri has no telemetry. This switch is off and cannot be turned on."
                    disabled
                  >
                    <Switch
                      id="setting-telemetry"
                      checked={settings.anonymous_telemetry}
                      onCheckedChange={(v) => updateSetting('anonymous_telemetry', v)}
                      disabled
                    />
                  </SettingRow>
                  <SettingRow
                    htmlFor="setting-auto-remember"
                    title="Auto-remember"
                    description="Let Anukri keep small notes about your preferences and ongoing work. You can review and forget them at any time."
                  >
                    <Switch
                      id="setting-auto-remember"
                      checked={settings.auto_remember}
                      onCheckedChange={(v) => updateSetting('auto_remember', v)}
                    />
                  </SettingRow>
                </SettingSection>
              </TabsContent>

              <TabsContent value="providers">
                <PanelTitle>Providers</PanelTitle>
                <SettingSection>
                  <SettingRow
                    htmlFor="setting-ollama-host"
                    title="Ollama host"
                    description="Where Anukri talks to your model server."
                  >
                    <Input
                      id="setting-ollama-host"
                      value={settings.ollama_host}
                      onChange={(e) => updateSetting('ollama_host', e.target.value)}
                      className="w-60 font-mono"
                    />
                  </SettingRow>
                  <SettingRow
                    htmlFor="setting-ollama-num-ctx"
                    title="Ollama context window"
                    description="Maximum context length for local models (default: 32768)."
                  >
                    <Input
                      id="setting-ollama-num-ctx"
                      type="number"
                      value={settings.ollama_num_ctx || ''}
                      onChange={(e) => updateSetting('ollama_num_ctx', parseInt(e.target.value) || 32768)}
                      className="w-60 font-mono"
                    />
                  </SettingRow>
                  <div className="py-4">
                    <div className="flex items-center gap-3">
                      <Button variant="outline" size="sm" onClick={testConnection}>
                        Test connection
                      </Button>
                      {connectionStatus !== 'unknown' && (
                        <span
                          className={cn(
                            'flex items-center gap-1.5 text-sm',
                            connectionStatus === 'connected' ? 'text-success' : 'text-destructive'
                          )}
                        >
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              connectionStatus === 'connected' ? 'bg-success' : 'bg-destructive'
                            )}
                          />
                          {connectionStatus === 'connected' ? 'Connected' : 'Not reachable'}
                        </span>
                      )}
                    </div>
                    {connectionError && (
                      <div className="mt-3 max-w-md rounded-md border border-destructive/20 bg-destructive/5 p-3 font-mono text-xs break-words text-destructive">
                        {connectionError}
                      </div>
                    )}
                  </div>
                  <SettingRow
                    htmlFor="setting-extraction-model"
                    title="Graph extraction model"
                    description="Lightweight model used to extract knowledge graph nodes from conversations. Choose 'Use active model' to use the active chat model."
                  >
                    <Select
                      value={settings.extraction_model || ACTIVE_MODEL}
                      onValueChange={(v) => updateSetting('extraction_model', v === ACTIVE_MODEL ? '' : v)}
                    >
                      <SelectTrigger id="setting-extraction-model" className="w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ACTIVE_MODEL}>Use active model</SelectItem>
                        {Object.entries(groupedModels).map(([providerName, providerModels]) => (
                          <SelectGroup key={providerName}>
                            <SelectLabel>{providerName}</SelectLabel>
                            {providerModels.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.name} {m.size ? `(${m.size})` : ''}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </SettingRow>
                </SettingSection>
              </TabsContent>

              <TabsContent value="personas">
                {isEditingPersona ? (
                  <div className="flex flex-col">
                    <div className="mb-6 flex items-center gap-2">
                      <Button variant="ghost" size="icon-sm" onClick={cancelEditPersona} aria-label="Back to personas">
                        <ArrowLeft />
                      </Button>
                      <h2 className="text-lg font-semibold text-foreground">
                        {editingPersonaId ? 'Edit Persona' : 'New Persona'}
                      </h2>
                    </div>

                    <div className="space-y-5">
                      <div className="space-y-1.5">
                        <Label htmlFor="persona-name">Name</Label>
                        <Input
                          id="persona-name"
                          value={editPersonaName}
                          onChange={(e) => setEditPersonaName(e.target.value)}
                          placeholder="e.g. Technical Writer, Code Reviewer"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="persona-desc">Description (optional)</Label>
                        <Input
                          id="persona-desc"
                          value={editPersonaDesc}
                          onChange={(e) => setEditPersonaDesc(e.target.value)}
                          placeholder="A brief explanation of what this persona does."
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="persona-prompt">System Prompt</Label>
                        <Textarea
                          id="persona-prompt"
                          value={editPersonaPrompt}
                          onChange={(e) => setEditPersonaPrompt(e.target.value)}
                          placeholder="You are a helpful assistant..."
                          className="h-56 resize-none font-mono"
                        />
                      </div>
                    </div>

                    <div className="mt-6 flex justify-end gap-2 border-t border-border pt-4">
                      <Button variant="ghost" onClick={cancelEditPersona}>
                        Cancel
                      </Button>
                      <Button
                        onClick={savePersona}
                        disabled={!editPersonaName.trim() || !editPersonaPrompt.trim()}
                      >
                        <Check />
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <PanelTitle>Personas</PanelTitle>
                    <SettingSection>
                      <SettingRow
                        htmlFor="setting-default-persona"
                        title="Global Default Persona"
                        description="The persona Anukri uses for new chats outside a project."
                      >
                        <Select
                          value={settings.default_persona_id || ''}
                          onValueChange={(v) => updateSetting('default_persona_id', v)}
                        >
                          <SelectTrigger id="setting-default-persona" className="w-60">
                            <SelectValue placeholder="Choose a persona" />
                          </SelectTrigger>
                          <SelectContent>
                            {personas.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </SettingRow>
                    </SettingSection>

                    <SettingSection label="Manage Personas">
                      <div className="space-y-2 pt-2">
                        {personas.map((p) => (
                          <div key={p.id} className="rounded-lg border border-border bg-card px-4 py-3">
                            <div className="flex items-center justify-between gap-4">
                              <h4 className="text-sm font-medium text-foreground">{p.name}</h4>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() => startEditPersona(p)}
                                  title="Edit persona"
                                  aria-label={`Edit ${p.name}`}
                                  className="text-muted-foreground"
                                >
                                  <Pencil />
                                </Button>
                                {p.id !== 'default-assistant' && (
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={() => removePersona(p.id)}
                                    title="Delete persona"
                                    aria-label={`Delete ${p.name}`}
                                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  >
                                    <Trash2 />
                                  </Button>
                                )}
                              </div>
                            </div>
                            {p.description && (
                              <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
                            )}
                          </div>
                        ))}

                        <Button
                          variant="outline"
                          onClick={() => startEditPersona()}
                          className="w-full border-dashed text-muted-foreground"
                        >
                          <Plus />
                          Create New Persona
                        </Button>
                      </div>
                    </SettingSection>
                  </>
                )}
              </TabsContent>
            </div>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
