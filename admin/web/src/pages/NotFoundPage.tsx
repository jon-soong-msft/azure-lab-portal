import { SearchRegular } from '@fluentui/react-icons';
import { AppLink } from '../components/AppLink';
import { EmptyState } from '../components/Feedback';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <EmptyState icon={<SearchRegular />} title="Page not found" action={<AppLink to="/">Go to labs</AppLink>}>
      The page you are looking for does not exist.
    </EmptyState>
  );
}
