type ClassroomRouteStatusProps = {
  error?: string;
};

function ClassroomRouteStatus({ error }: ClassroomRouteStatusProps) {
  return (
    <main className="classroom-route-status">
      {error ? (
        <>
          <p role="alert">{error}</p>
          <a href="/">Return to editor</a>
        </>
      ) : (
        <p role="status" aria-live="polite">Loading classroom…</p>
      )}
    </main>
  );
}

export default ClassroomRouteStatus;
