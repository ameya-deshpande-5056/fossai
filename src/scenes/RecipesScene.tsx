import { useEffect, useState } from 'react';
import { UtensilsCrossed, Plus, Trash2, Download, Clock, Users } from 'lucide-react';

export interface RecipeItem {
  id: string;
  title: string;
  servings: number;
  prep_minutes: number;
  ingredients: string[];
  steps: string[];
  notes: string;
  tags: string[];
}

export function RecipesScene() {
  const [recipes, setRecipes] = useState<RecipeItem[]>([]);
  const [active, setActive] = useState<RecipeItem | null>(null);
  const [title, setTitle] = useState('');
  const [servings, setServings] = useState(2);
  const [prep, setPrep] = useState(20);
  const [ingredientsText, setIngredientsText] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [notes, setNotes] = useState('');

  async function refresh() {
    const r = await fetch('/api/recipes');
    const d = await r.json();
    setRecipes(d.recipes || []);
  }

  useEffect(() => { refresh(); }, []);

  async function saveRecipe() {
    if (!title.trim()) return;
    await fetch('/api/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim(),
        servings,
        prep_minutes: prep,
        ingredients: ingredientsText.split('\n').map((s) => s.trim()).filter(Boolean),
        steps: stepsText.split('\n').map((s) => s.trim()).filter(Boolean),
        notes,
        tags: ['local'],
      }),
    });
    setTitle(''); setIngredientsText(''); setStepsText(''); setNotes('');
    await refresh();
  }

  async function removeRecipe(id: string) {
    await fetch(`/api/recipes/${id}`, { method: 'DELETE' });
    if (active?.id === id) setActive(null);
    await refresh();
  }

  function exportMarkdown(r: RecipeItem) {
    const md = `# ${r.title}\n\n- Servings: ${r.servings}\n- Prep: ${r.prep_minutes} min\n\n## Ingredients\n${r.ingredients.map((i) => `- ${i}`).join('\n')}\n\n## Steps\n${r.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}\n\n${r.notes ? `## Notes\n${r.notes}\n` : ''}`;
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="scene-container" style={{ padding: 24, maxWidth: 960, margin: '0 auto', width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
        <UtensilsCrossed size={20} style={{ color: 'var(--loci-accent)' }} />
        <h2 style={{ margin: 0, fontSize: 20 }}>Recipes</h2>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
        <div style={{ background: 'var(--loci-bg-card)', border: '1px solid var(--loci-separator)', borderRadius: 'var(--loci-radius-md)', padding: 16 }}>
          <h3 style={{ marginTop: 0, fontSize: 15 }}>New Recipe</h3>
          <input className="input" placeholder="Recipe title" value={title} onChange={(e) => setTitle(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <input className="input" type="number" min={1} value={servings} onChange={(e) => setServings(Number(e.target.value))} placeholder="Servings" style={{ width: 90 }} />
            <input className="input" type="number" min={1} value={prep} onChange={(e) => setPrep(Number(e.target.value))} placeholder="Prep min" style={{ width: 100 }} />
          </div>
          <textarea className="input" rows={4} placeholder="Ingredients (one per line)" value={ingredientsText} onChange={(e) => setIngredientsText(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          <textarea className="input" rows={4} placeholder="Steps (one per line)" value={stepsText} onChange={(e) => setStepsText(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          <button className="btn-primary" onClick={saveRecipe} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Plus size={14} /> Save Recipe
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {recipes.length === 0 && (
            <div style={{ color: 'var(--loci-text-tertiary)', padding: 16, border: '1px dashed var(--loci-separator)', borderRadius: 'var(--loci-radius-md)' }}>
              No recipes saved yet. Add one on the left and export as Markdown.
            </div>
          )}
          {recipes.map((r) => (
            <div key={r.id} style={{ background: 'var(--loci-bg-card)', border: '1px solid var(--loci-separator)', borderRadius: 'var(--loci-radius-md)', padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ cursor: 'pointer' }} onClick={() => setActive(r)}>{r.title}</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="row-mini-btn" onClick={() => exportMarkdown(r)} title="Export Markdown"><Download size={14} /></button>
                  <button className="row-mini-btn" onClick={() => removeRecipe(r.id)} title="Delete"><Trash2 size={14} /></button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--loci-text-secondary)', marginTop: 4 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Users size={12} /> {r.servings}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={12} /> {r.prep_minutes}m</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
