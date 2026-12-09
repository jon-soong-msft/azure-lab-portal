import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Tooltip } from '@fluentui/react-components';
import type { ButtonProps } from '@fluentui/react-components';
import { CheckmarkRegular, CopyRegular } from '@fluentui/react-icons';
import { errorMessage } from '../api/client';
import { useNotify } from '../hooks/useNotify';
import { copyText } from '../utils/clipboard';

export interface CopyButtonProps {
  text: string;
  /** Tooltip; also the accessible name of icon-only buttons, e.g. "Copy activation code for s01". */
  label: string;
  /** Toast shown after copying. */
  copiedMessage?: string;
  /** Visible text; without it the button is icon-only. */
  children?: ReactNode;
  appearance?: ButtonProps['appearance'];
  size?: ButtonProps['size'];
  icon?: ButtonProps['icon'];
}

export function CopyButton({ text, label, copiedMessage = 'Copied to the clipboard', children, appearance = 'subtle', size = 'small', icon }: CopyButtonProps) {
  const notify = useNotify();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const onClick = async () => {
    try {
      await copyText(text);
      setCopied(true);
      notify.success(copiedMessage);
    } catch (error) {
      notify.error('Could not copy', errorMessage(error));
    }
  };

  const buttonIcon = copied ? <CheckmarkRegular /> : (icon ?? <CopyRegular />);
  if (children) {
    return (
      <Tooltip content={label} relationship="description" withArrow>
        <Button appearance={appearance} size={size} icon={buttonIcon} onClick={onClick}>
          {children}
        </Button>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={label} relationship="label" withArrow>
      <Button appearance={appearance} size={size} icon={buttonIcon} onClick={onClick} />
    </Tooltip>
  );
}
