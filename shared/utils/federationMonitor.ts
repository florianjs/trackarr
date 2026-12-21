export const reasons=['local','single','untracked','large','waiting','lost','stale','changed',
  'expired','paused','shared','withdrawn','closed','invalid','verified'] as const;
export type Diagnosis=typeof reasons[number];
export const monitorPageSize=10;

export function nextStep(state:Diagnosis) {
  switch (state) {
    case 'local': case 'single': return 'pair';
    case 'untracked': return 'issue';
    case 'paused': return 'resume';
    case 'waiting': case 'lost': case 'stale': return 'check';
    case 'shared': case 'expired': case 'changed': return 'replace';
    case 'large': return 'size';
    case 'withdrawn': return 'notify';
    case 'invalid': return 'repair';
    default: return 'detail';
  }
}
export function canRequestCheck(state:Diagnosis) {
  return ['waiting','lost','stale','verified','withdrawn'].includes(state);
}
