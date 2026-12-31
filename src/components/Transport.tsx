import { Button } from '../ui/button';
import { Slider } from '../ui/slider';
import { SleepButton, type SleepButtonProps } from './SleepButton';
import { formatTime } from '../lib/format';
import type { PlaybackMode, PlayerState, Track } from '../types';
import {
  EqualizerIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from '../icons';

const MODE_LABEL: Record<PlaybackMode, string> = {
  normal: 'Off',
  shuffle: 'Shuffle on',
  repeat: 'Repeat all',
  'repeat-one': 'Repeat one',
};

function ModeIcon({ mode }: { mode: PlaybackMode }) {
  if (mode === 'shuffle') return <ShuffleIcon size={16} />;
  if (mode === 'repeat') return <RepeatIcon size={16} />;
  if (mode === 'repeat-one') return <RepeatOneIcon size={16} />;
  return <ShuffleIcon size={16} className="opacity-35" />;
}

interface TransportProps {
  player: PlayerState;
  track: Track | null;
  isPlaying: boolean;
  mode: PlaybackMode;
  eqEnabled: boolean;
  onSeek: (secs: number) => void;
  onCycleMode: () => void;
  onOpenEq: () => void;
  sleep: SleepButtonProps;
  queueOpen: boolean;
  onToggleQueue: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
}

/** Footer: seek bar, mode/EQ, transport buttons, and volume. */
export function Transport(props: TransportProps) {
  const { player, track, isPlaying, mode, eqEnabled } = props;
  const duration = track?.durationSecs ?? 0;

  return (
    <footer className="flex h-24 shrink-0 flex-col gap-2 border-t px-6 pb-3 pt-2">
      <div className="flex items-center gap-2">
        <span className="w-12 text-right text-xs tabular text-muted-foreground">
          {formatTime(player.positionSecs)}
        </span>
        <Slider
          className="flex-1"
          min={0}
          max={Math.max(duration, 1)}
          step={0.1}
          value={Math.min(player.positionSecs, duration)}
          onValueChange={props.onSeek}
          disabled={!track}
          aria-label="Seek"
        />
        <span className="w-12 text-xs tabular text-muted-foreground">{formatTime(duration)}</span>
      </div>

      <div className="flex items-center justify-between">
        {/* mode + EQ */}
        <div className="flex w-48 items-center gap-2">
          <Button
            variant={mode !== 'normal' ? 'secondary' : 'ghost'}
            size="icon"
            onClick={props.onCycleMode}
            title={MODE_LABEL[mode]}
            aria-label={MODE_LABEL[mode]}
          >
            <ModeIcon mode={mode} />
          </Button>
          <Button
            variant={eqEnabled ? 'secondary' : 'ghost'}
            size="icon"
            onClick={props.onOpenEq}
            title="Equalizer"
            aria-label="Equalizer"
          >
            <EqualizerIcon size={17} />
          </Button>
          <SleepButton {...props.sleep} />
        </div>

        {/* transport */}
        <div className="flex flex-1 items-center justify-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={props.onPrev}
            title="Previous"
            aria-label="Previous"
          >
            <SkipBackIcon size={20} />
          </Button>
          <Button
            variant="default"
            size="icon"
            onClick={props.onTogglePlay}
            className="h-11 w-11 rounded-full"
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
          </Button>
          <Button variant="ghost" size="icon" onClick={props.onNext} title="Next" aria-label="Next">
            <SkipForwardIcon size={20} />
          </Button>
        </div>

        {/* volume */}
        <div className="flex w-48 items-center justify-end gap-2">
          <Button
            variant={props.queueOpen ? 'secondary' : 'ghost'}
            size="icon"
            onClick={props.onToggleQueue}
            title="Queue"
            aria-label="Queue"
            aria-pressed={props.queueOpen}
          >
            <QueueIcon size={17} />
          </Button>
          <button
            onClick={props.onToggleMute}
            aria-pressed={player.volume === 0}
            className="text-muted-foreground hover:text-foreground"
            title="Mute"
            aria-label="Mute"
          >
            {player.volume > 0 ? <VolumeIcon size={17} /> : <VolumeMuteIcon size={17} />}
          </button>
          <Slider
            className="!w-24"
            min={0}
            max={1}
            step={0.01}
            value={player.volume}
            onValueChange={props.onVolume}
            aria-label="Volume"
          />
        </div>
      </div>
    </footer>
  );
}
