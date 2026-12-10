import React, { useEffect, useState } from 'react';
import { Check, Cpu, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/PageHeader';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { providerRegistry } from '@/providers/registry';
import type { ModelInfo } from '@/types';
import { cn } from '@/utils';

function ModelRow({ model, isActive, onUse }: { model: ModelInfo; isActive: boolean; onUse: (id: string) => void }) {
  return (
    <tr
      className={cn(
        'border-b border-border transition-colors',
        isActive ? 'bg-primary/[0.04]' : 'hover:bg-accent/60'
      )}
    >
      <td className="py-3.5 pl-4">
        <div className="flex items-center gap-3">
          <div className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md',
            isActive ? 'bg-primary/10' : 'bg-muted'
          )}>
            <Cpu className={cn('size-4', isActive ? 'text-primary' : 'text-muted-foreground')} />
          </div>
          <div>
            <div className="font-mono text-sm font-medium text-foreground">{model.name}</div>
            <div className="text-xs text-muted-foreground">
              {model.vendor && `${model.vendor}`}
              {model.pulledAt && ` · pulled ${new Date(model.pulledAt).toLocaleDateString()}`}
            </div>
          </div>
        </div>
      </td>
      <td className="py-3.5 pr-6 text-right font-mono text-sm text-muted-foreground tabular-nums">
        {model.size || '—'}
      </td>
      <td className="py-3.5 pr-6 text-right font-mono text-sm text-muted-foreground tabular-nums">
        {model.contextLength ? `${model.contextLength >= 1000 ? `${model.contextLength / 1000}k` : model.contextLength}` : '—'}
      </td>
      <td className="py-3.5 pr-4 text-right">
        {isActive ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-md bg-primary/10 px-2.5 text-xs font-medium text-primary">
            <Check className="size-3.5" />
            Active
          </span>
        ) : (
          <Button variant="outline" size="sm" onClick={() => onUse(model.id)} className="h-7 px-2.5 text-xs">
            Use
          </Button>
        )}
      </td>
    </tr>
  );
}

export function ModelsPage() {
  const { providers, activeModelId, setActiveModel, setIsConnected } = useProviderStore();
  const { settings } = useSettingsStore();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(false);

  const loadModels = async () => {
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;
    const endpoint = settings.ollama_host || defaultProvider.endpoint;
    const provider = providerRegistry.createOllama(defaultProvider.id, endpoint);

    setLoading(true);
    try {
      const health = await provider.healthCheck();
      setConnected(health.connected);
      setIsConnected(health.connected);
      if (health.connected) {
        const fetchedModels = await provider.listModels();
        setModels(fetchedModels);
        if (!activeModelId && fetchedModels.length > 0) {
          setActiveModel(fetchedModels[0].id);
        }
      }
    } catch {
      setConnected(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (providers.length > 0) loadModels();
  }, [providers, settings.ollama_host]);

  return (
    <div className="px-12 py-12 max-w-4xl">
      <PageHeader
        label="Model server"
        title="Models"
        description="Open-weight language models, served by your Ollama server. Pull what you want, keep what you use, forget the rest."
        actions={
          <Button variant="outline" size="sm" onClick={loadModels} disabled={loading}>
            <RefreshCw className={cn(loading && 'animate-spin')} />
            Refresh
          </Button>
        }
      />

      {!connected && !loading && (
        <div className="mb-6 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          Ollama is not connected. Make sure Ollama is running at{' '}
          <code className="font-mono text-xs">{settings.ollama_host}</code>
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-sm text-muted-foreground">Loading models...</div>
      ) : (
        <table className="w-full">
          <thead>
            <tr className="section-label border-b border-border">
              <th className="text-left py-3 pl-4 font-medium">Name</th>
              <th className="text-right py-3 pr-6 font-medium">Size</th>
              <th className="text-right py-3 pr-6 font-medium">Context</th>
              <th className="text-right py-3 pr-4 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {models.length === 0 && (
              <tr>
                <td colSpan={4} className="py-12 text-center text-sm text-muted-foreground">
                  {connected ? 'No models found. Run `ollama pull llama3.2` to get started.' : 'Connect to Ollama to see models.'}
                </td>
              </tr>
            )}
            {models.map((model) => (
              <ModelRow
                key={model.id}
                model={model}
                isActive={model.id === activeModelId}
                onUse={setActiveModel}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
