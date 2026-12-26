import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import CollapsibleLearningGoal from '../../src/components/CollapsibleLearningGoal';

const host = document.createElement('div');
host.id = 'learning-goal-test-harness';
host.style.cssText = 'position:fixed;top:12px;left:12px;z-index:10000';
document.body.append(host);
const root = createRoot(host);

export function renderGoal(description: string | null, width: number, instance = 'one') {
  root.render(
    <StrictMode>
      <div className="presentation-meta" style={{ width }}>
        <CollapsibleLearningGoal key={instance} description={description} />
      </div>
    </StrictMode>
  );
}

export function setWidth(width: number) {
  const panel = host.querySelector<HTMLElement>('.presentation-meta');
  if (panel) panel.style.width = `${width}px`;
}

export function renderPair(description: string) {
  root.render(
    <StrictMode>
      <div className="presentation-meta" style={{ width: 280 }}>
        <CollapsibleLearningGoal description={description} />
        <CollapsibleLearningGoal description={description} />
      </div>
    </StrictMode>
  );
}

export function removeHarness() {
  root.unmount();
  host.remove();
}
