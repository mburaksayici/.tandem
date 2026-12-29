/** Data on its way: quiet rows in place of the content, shown only when it takes longer than a moment. */
export const Loading = ({ label }: { label: string }) => <div className="loading" role="status" aria-label={label}><i /><i /><i /></div>;
