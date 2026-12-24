import { toast } from 'sonner';
import { Check, ChevronDown, Code2, Copy, Download, Image } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { savePictureAs, saveTextAs } from '@/components/chat/SaveAnswerMenu';
import { asMermaid, asPng, drawDiagram } from '@/services/diagram';
import { useState } from 'react';
import { mistakeIn } from './Diagram';

const png = async (source: string) => asPng(await drawDiagram(source));

/** Save it as a PNG. A text with a mistake has no picture, and says so. */
export async function saveDiagram(source: string, title: string) {
  try {
    await savePictureAs(await png(source), title);
  } catch (e) {
    toast.error('Could not save the picture', { description: mistakeIn(String(e)) });
  }
}

/** Copy for Word and PowerPoint, and the ways to keep a diagram as a file. */
export function SaveDiagram({ source, title }: { source: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      // The picture is given as a promise, or the click is too long ago.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(source) })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      toast.error('Could not copy the picture', { description: mistakeIn(String(e)) });
    }
  };
  const saveSvg = () =>
    drawDiagram(source).then(
      (d) => saveTextAs(d.svg, title, 'svg'),
      (e) => toast.error('Could not save the picture', { description: mistakeIn(String(e)) }),
    );
  const items = [
    { name: 'PNG picture', hint: 'For slides, chats and documents', icon: Image, save: () => saveDiagram(source, title), key: 'Ctrl S' },
    {
      name: 'SVG picture',
      hint: 'Stays sharp at every size',
      icon: Download,
      save: saveSvg,
    },
    { name: 'Mermaid text', hint: 'To change it in another program', icon: Code2, save: async () => saveTextAs(await asMermaid(source), title, 'mmd') },
  ];
  return (
    <ButtonGroup aria-label="Copy or save the diagram">
      <Button variant="outline" size="sm" onClick={copy} title="Copy the picture, to paste it in Word or PowerPoint">
        {copied ? <Check /> : <Copy />}
        {copied ? 'Copied' : 'Copy picture'}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" aria-label="Save as a file" title="Save as a file">
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {items.map((o) => (
            <DropdownMenuItem key={o.name} onSelect={() => void o.save()} className="items-start py-2">
              <o.icon className="mt-0.5" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{o.name}</span>
                <span className="text-xs text-muted-foreground">{o.hint}</span>
              </span>
              {o.key && <span className="pt-0.5 text-xs text-muted-foreground">{o.key}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}
