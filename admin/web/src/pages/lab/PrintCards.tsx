import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Seat } from '../../api/types';

export interface PrintCardsProps {
  labName: string;
  portalUrl: string;
  seats: Seat[];
  inviteLink: (seat: Seat) => string;
}

/**
 * One card per seat (lab, portal URL, seat, activation code, invite link), rendered straight into <body>.
 * While mounted, body gets the `printing-cards` class: styles.css then prints only the cards.
 */
export function PrintCards({ labName, portalUrl, seats, inviteLink }: PrintCardsProps) {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'print-root';
    element.setAttribute('aria-hidden', 'true');
    return element;
  });

  useLayoutEffect(() => {
    document.body.append(host);
    document.body.classList.add('printing-cards');
    return () => {
      document.body.classList.remove('printing-cards');
      host.remove();
    };
  }, [host]);

  return createPortal(
    <div className="print-grid" data-testid="print-cards">
      {seats.map((seat) => (
        <article key={seat.id} className="print-card">
          <h2>{labName}</h2>
          <div>
            Seat <strong>{seat.name}</strong>
            {seat.label ? ` · ${seat.label}` : ''}
          </div>
          <div className="print-label">Go to</div>
          <div>{portalUrl}</div>
          <div className="print-label">Activation code</div>
          <div className="print-code">{seat.accessCode}</div>
          <div className="print-label">Or open this link</div>
          <div className="print-link">{inviteLink(seat)}</div>
        </article>
      ))}
    </div>,
    host,
  );
}
