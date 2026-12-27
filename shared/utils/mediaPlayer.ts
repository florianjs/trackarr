export interface PlayerSettings {
  enabled: boolean;
  percent: number;
  billing: 'pieces' | 'file';
  intro: boolean;
}

export interface MediaFile {
  index: number;
  name: string;
  size: number;
}

export interface PlayerMenu {
  files: MediaFile[];
  policy: PlayerSettings;
}

export interface MediaTrack {
  index: number;
  label: string;
  bitmap?: boolean;
}

export interface Playback {
  id: string;
  duration: number;
  audio: MediaTrack[];
  subtitles: MediaTrack[];
  direct: boolean;
}

export function mediaCost(bytes: number, percent: number) {
  return Math.floor(bytes / 100) * percent + Math.floor((bytes % 100) * percent / 100);
}
