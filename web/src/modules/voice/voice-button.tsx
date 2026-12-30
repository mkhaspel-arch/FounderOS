import { Mic, Radio } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Kbd, KbdGroup, formatShortcut } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { isCallActive } from './protocol';
import { toggleVoice, useVoicePanel } from './store';

export type VoiceTriggerButtonProps = {
  threadId?: string | null;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  showShortcut?: boolean;
  className?: string;
};

/**
 * Accessible trigger button for the Gemini Live voice panel. Reads only the
 * lightweight external store so mounting it never triggers network requests.
 */
export function VoiceTriggerButton({
  threadId,
  size = 'icon-sm',
  variant = 'ghost',
  showShortcut = false,
  className,
}: VoiceTriggerButtonProps) {
  const voice = useVoicePanel();
  const active = isCallActive(voice.callState);
  const label = active ? 'Voice call active' : 'Voice call';

  const button = (
    <Button
      size={size}
      variant={variant}
      aria-label={label}
      aria-pressed={voice.open}
      data-testid="voice-trigger"
      className={cn('relative', className)}
      onClick={() => toggleVoice(threadId)}
    >
      {active ? <Radio className="text-g-accent-ink" /> : <Mic />}
      {active ? (
        <span
          aria-hidden
          className="absolute end-1 top-1 size-1.5 rounded-full bg-g-accent shadow-[0_0_6px_var(--gl-glow)]"
        />
      ) : null}
    </Button>
  );

  if (!showShortcut) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom">
        {label}{' '}
        <KbdGroup>
          {formatShortcut('mod+shift+v').map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </KbdGroup>
      </TooltipContent>
    </Tooltip>
  );
}
