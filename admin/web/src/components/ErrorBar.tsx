import { Button, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle } from '@fluentui/react-components';
import { errorMessage } from '../api/client';

export interface ErrorBarProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}

/** An error MessageBar; renders nothing when there is no error. */
export function ErrorBar({ error, title = 'Something went wrong', onRetry }: ErrorBarProps) {
  if (!error) return null;
  return (
    <MessageBar intent="error" layout="multiline">
      <MessageBarBody>
        <MessageBarTitle>{title}</MessageBarTitle>
        {errorMessage(error)}
      </MessageBarBody>
      {onRetry && (
        <MessageBarActions>
          <Button size="small" onClick={onRetry}>
            Try again
          </Button>
        </MessageBarActions>
      )}
    </MessageBar>
  );
}
