import { useNotificationStore } from '~/stores/notifications';

interface Purchase {
  price: number;
  balance: number;
  art?: string;
}

interface Question {
  message: string;
  purchase?: Purchase;
  reason?: boolean;
}

// One active decision per application. Closing or navigating never approves it.
export const useActionDialog = defineStore('actionDialog', () => {
  const question = shallowRef<Question | null>(null);
  let resolve: ((answer: string | null) => void) | undefined;
  function ask(value: Question): Promise<string | null> {
    if (question.value) return Promise.resolve(null);
    return new Promise(done => {
      resolve = done;
      question.value = value;
    });
  }
  function finish(answer: string | null) {
    question.value = null;
    resolve?.(answer);
    resolve = undefined;
  }
  return { question, ask, finish };
});

export async function requestConfirmation(message: string, purchase?: Purchase) {
  return (await useActionDialog().ask({ message, purchase })) !== null;
}

export function requestReason(message: string) {
  return useActionDialog().ask({ message, reason: true });
}

export function notifyFailure(message: string) {
  useNotificationStore().error(message);
}
