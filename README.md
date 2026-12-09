# XR Editor (Multi-Scene MVP Slice)

Local-first XR editor prototype built with Vite + React + TypeScript.

## Prerequisites
- Node.js 18+
- npm 9+

## Run Locally
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start development server:
   ```bash
   npm run dev
   ```
3. Open the local URL shown in terminal (usually `http://localhost:5173`).

## Build Artifacts
- Run `npm run build` before serving or deploying `dist`, then run `node tests/verifyBuildArtifacts.mjs` to verify that the generated entry point and its assets match.
- `dist/index.html` is tracked but generated assets are ignored. Do not deploy that tracked file on its own; a clean checkout needs a fresh build.

## Authentication
- Authentication now uses Supabase Auth on the client so users can sign up, log in, and log out while keeping ownership and editing tied to real accounts.
- Guests can still access the starting page, generate a 360 scene, select a catalog location, and browse Explore.
- Guests cannot edit, save, or publish until they sign in.
- Required client environment variables:
  ```env
  VITE_SUPABASE_URL=your-supabase-project-url
  VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
  ```
- Local setup:
  1. Create or open a Supabase project.
  2. Enable Email/Password auth in the Supabase dashboard.
  3. Add the two `VITE_SUPABASE_*` variables to `.env.local`.
  4. Restart `npm run dev`.
- Vercel setup:
  1. In your Vercel project settings, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
  2. Redeploy after saving the variables.
- Only the public anon key is used in the frontend. Do not expose a Supabase service-role key in Vite environment variables.

### Password setup and recovery
- Invited users can set a password from an invitation link or from **Profile > Edit Profile > Set or change password** while signed in. Existing invitations to the site root are supported.
- The login form offers **Forgot Password**. Recovery links use the existing root redirect and are handled at `/auth/set-password` in an isolated, per-tab session. Signup confirmation requires an explicit choice before changing the editor account.
- In Supabase Auth URL Configuration, an administrator must verify that the existing `https://editor.udeesa.com/` root redirect remains allowed. Add exact staging and local root URLs as needed. Vercel must serve the SPA at `/auth/set-password` for callback refreshes.
- Verify the live email templates, invitation expiry, SMTP provider, rate limits, and password/security settings before rollout. Password changes may invalidate other sessions for the same user depending on Supabase settings. The callback does not automatically sign the student into the editor.
- Test with authorized staging accounts and staging email delivery before deploying. Never put service-role keys or real students' credentials in client code or logs.
- Local drafts are stored separately per account and project, with a separate guest scope. Older unscoped `xr-editor.local-draft.v1` data remains on the device but is not restored or assigned automatically because its owner cannot be established. Save or export legacy work before rollout; an owner-verified recovery workflow is still needed for legacy-only drafts.
- Browser storage is not an isolation boundary against another person with access to the same browser profile or against same-origin scripts. Use separate browser/OS profiles on shared devices.
- Callback query credentials are rejected and removed from the browser address; a server or intermediary may already have received a query string before the page loads. Email templates should use Supabase's standard fragment-based implicit redirects.

## Individual Profiles
- Authenticated users now get an `individual` profile record on first sign-in or first profile refresh.
- Guest mode is still supported. Guests can preview scenes and browse published experiences, then sign in when they want to edit or save.
- Profile data lives in the Supabase `profiles` table, and the SQL migrations are stored at:
  - [supabase/migrations/create_profiles.sql](/Users/homecomputer/xr-editor/supabase/migrations/create_profiles.sql)
  - [supabase/migrations/add_profile_avatar_bio.sql](/Users/homecomputer/xr-editor/supabase/migrations/add_profile_avatar_bio.sql)
- The table includes:
  - `user_id`
  - `email`
  - `display_name`
  - `organization`
  - `avatar_url`
  - `bio`
  - `profile_type`
  - `role`
  - `created_at`
  - `updated_at`
- Row Level Security is enabled. The SQL adds policies so authenticated users can only:
  - select their own profile
  - insert their own profile
  - update their own profile
- To apply the SQL in Supabase:
  1. Open the Supabase dashboard.
  2. Open **SQL Editor**.
  3. Paste the contents of `supabase/migrations/create_profiles.sql` and run it.
  4. Paste the contents of `supabase/migrations/add_profile_avatar_bio.sql` and run it.
  5. Confirm the `profiles` table exists and RLS is enabled.
  6. Sign up or log in through the app.
  7. Open **Profile** from the auth controls and confirm your row is created automatically.

## Cloud Projects
- Authenticated users can now save full XR editor projects to their account without changing the existing local-draft workflow.
- The authoring panel's **Save** action saves the complete project to the account and closes the panel only after confirmation. If saving fails or edits arrive during the request, the panel stays open and the local draft remains available.
- The browser remembers the cloud project associated with its local draft so later saves update the same project. New saves use a stable project ID when retrying an interrupted request.
- Guests can generate or select a scene and preview it, but only authenticated users can author, save, or publish projects.
- Saved projects now appear in the signed-in profile panel as experience cards with an active-scene panorama preview, title, and `Draft` / `Published` badge.
- Logged-in users can also create a brand-new saved XR project directly from the profile grid by choosing **Upload** or **Generate**. New projects are saved as `Draft` by default.
- Cloud project data lives in the Supabase `projects` table, and the SQL migrations are stored at:
  - [supabase/migrations/create_projects.sql](/Users/homecomputer/xr-editor/supabase/migrations/create_projects.sql)
  - [supabase/migrations/add_project_status.sql](/Users/homecomputer/xr-editor/supabase/migrations/add_project_status.sql)
  - [supabase/migrations/add_published_project_explore_policy.sql](/Users/homecomputer/xr-editor/supabase/migrations/add_published_project_explore_policy.sql)
- The table includes:
  - `user_id`
  - `title`
  - `description`
  - `project_data`
  - `status`
  - `thumbnail_url`
  - `created_at`
  - `updated_at`
- `thumbnail_url` is currently derived from the active scene panorama when a project is saved. If that panorama is a data URL, the preview will also be stored inline for now. Moving preview assets into storage can happen later if payload size becomes a concern.
- `Published` controls whether a project appears in the public Explore feed. Creators can also share a specific project privately through classroom links, even if it is not globally published.
- Row Level Security is enabled. The SQL adds policies so authenticated users can only:
  - select their own projects
  - insert their own projects
  - update their own projects
  - delete their own projects
- The Explore migration adds one additional public-facing rule:
  - anyone can read projects where `status = 'published'`
  - drafts remain private
- The Explore migration also creates `public.public_creator_profiles`, a safe public view exposing creator-facing profile fields used on Explore cards:
  - `display_name`
  - `organization`
  - `avatar_url`
  - `bio`
- To apply the SQL in Supabase:
  1. Open the Supabase dashboard.
  2. Open **SQL Editor**.
  3. Paste the contents of `supabase/migrations/create_projects.sql` and run it.
  4. Paste the contents of `supabase/migrations/add_project_status.sql` and run it.
  5. Paste the contents of `supabase/migrations/add_published_project_explore_policy.sql` and run it.
  6. Confirm the `projects` table exists and RLS is enabled.
  7. Sign up or log in through the app.
  8. Use **Save to Account** from the Project panel, or create a new draft from the **Profile** grid via **Upload** or **Generate**.
  9. Open **Profile** from the auth controls to confirm the project is stored in the experience grid.

## Explore
- The top header now includes **Explore**, available to both guests and signed-in users.
- Explore shows all `Published` XR projects from every account in a shared community grid with:
  - preview thumbnail
  - title
  - published badge
  - creator display info
  - updated date
- Draft projects remain private and do not appear in Explore.
- Opening an Explore project as a guest always loads it in **Present Mode**.
- Opening someone else's Explore project while signed in also loads it in **Present Mode**.
- Opening your own published Explore project preserves owner editing access.
- Because of that:
  - `cloudProjectId` remains unset for non-owned explored projects
  - analytics ownership behavior is preserved
  - **Save a Copy / Save to Account** creates the current user's own copy instead of overwriting the original published project
- Explore also supports a curated **Featured Experiences** section with 10 Udēēsa-admin-defined external immersive experiences.
- Featured external experiences are view-only:
  - they are not loaded as native `project_data`
  - they do not expose edit, save, publish, or analytics-owner controls
  - they open in a dedicated external viewer with an iframe when the host allows embedding
  - they always include an **Open in New Tab** fallback because some hosts block iframe embedding
- Featured external experience thumbnails should be stored in `public/featured-thumbnails` and referenced with `/featured-thumbnails/name.jpg`. Use 16:9 images, ideally `1280x720` or larger.
- Featured cards use **Target Audience / Applicability** labels such as `XLTV1.2`, `Global Studies`, `Events`, `STEM + Skill Building`, and `Museums` rather than provider labels.
- The Scene Library / Catalog can also surface the same featured external experiences in a separate view-only section. Selecting a native catalog scene still applies it to the active panorama as before.
- Curated external links are defined locally and are not user-submitted. Do not accept arbitrary external URLs without validation and moderation.

### Explore Troubleshooting
- If Featured Experiences load but native published Udēēsa projects do not, verify the public Explore policy exists:

```sql
drop policy if exists "Anyone can view published projects" on public.projects;

create policy "Anyone can view published projects"
on public.projects
for select
using (status = 'published');

grant select on public.projects to anon, authenticated;
```

- Confirm there are native published rows to load:

```sql
select id, user_id, title, status, updated_at
from public.projects
where status = 'published'
order by updated_at desc;
```

- Confirm the live `public.projects` column names match what the frontend selects:

```sql
select column_name
from information_schema.columns
where table_schema = 'public'
and table_name = 'projects'
order by ordinal_position;
```

## Project Analytics Foundation
- Saved cloud projects can now record lightweight engagement analytics events in Supabase for future dashboard work.
- The analytics SQL migration lives at:
  - [supabase/migrations/create_project_analytics.sql](/Users/homecomputer/xr-editor/supabase/migrations/create_project_analytics.sql)
  - [supabase/migrations/update_public_analytics_insert_policy.sql](/Users/homecomputer/xr-editor/supabase/migrations/update_public_analytics_insert_policy.sql)
- MVP analytics currently track these event types:
  - `session_start`
  - `session_end`
  - `scene_view`
  - `hotspot_open`
  - `hotspot_complete`
  - `question_answer`
  - `reflection_submit`
  - `project_complete`
- In this phase, analytics run for:
  - cloud-saved project preview / present sessions
  - creator-owned preview sessions
  - public Explore views of `Published` experiences
- Anonymous Explore viewers are tracked by `session_id` with `user_id = null`.
- Public users can insert analytics events for `Published` projects only.
- Only project owners can read analytics for their own projects.
- Draft projects remain private and do not accept public analytics inserts.
- Tracked events are stored in `public.project_analytics_events` and include scene context, hotspot context, progress snapshots, timestamps, and lightweight device/browser info.
- Dashboard and reporting UI are intentionally not included yet; this phase only lays the tracking foundation.

## Project Analytics Dashboard
- Each saved project card in the signed-in profile grid now includes **View Analytics**.
- The analytics dashboard loads tracked events for that specific cloud project and surfaces MVP metrics such as:
  - sessions
  - average time
  - completion rate
  - top insight zone
  - device usage
  - reflection submissions
  - scene reach
- Some metrics are intentionally approximate in this phase. For example, average time is inferred from the first and last tracked event in each session.
- True spatial heatmaps are a future phase. The current dashboard includes a legend and engagement summaries, not precise viewer-position heatmaps.
- Hotspot interaction events now also record approximate spatial metadata such as `yaw`, `pitch`, and scene identifiers, which lets the dashboard render heatmap-style engagement blobs over the project preview.
- Published experiences opened through Explore now write analytics events back to the original published project ID, so creator dashboards can reflect public engagement without giving viewers edit access.
- The dashboard now includes:
  - a heatmap-style preview overlay for the active scene
  - scene reach percentages across the learning pathway
  - a reflection details view for submitted written responses
  - CSV export of raw tracked analytics events
  - a refresh action to pull in the latest public engagement events

## Classroom Links
- Each saved project card in the signed-in profile panel now includes a **Classrooms** action for project owners.
- Classroom links live in the Supabase `project_classrooms` table, and the SQL migrations are stored at:
  - [supabase/migrations/create_project_classrooms.sql](/Users/homecomputer/xr-editor/supabase/migrations/create_project_classrooms.sql)
  - [supabase/migrations/add_classroom_context_to_analytics.sql](/Users/homecomputer/xr-editor/supabase/migrations/add_classroom_context_to_analytics.sql)
  - [supabase/migrations/fix_classroom_project_loader_rpc.sql](/Users/homecomputer/xr-editor/supabase/migrations/fix_classroom_project_loader_rpc.sql)
- Creators can create named classroom or group links per project, copy the generated URL, deactivate links, and delete links from the classroom manager panel.
- Classroom share URLs use the `/classroom/:shareSlug` path and resolve through a Supabase RPC that returns only the active classroom record and its linked project.
- [vercel.json](/Users/homecomputer/xr-editor/vercel.json) now rewrites `/classroom/:shareSlug` to the app shell so direct classroom-link opens work on Vercel without exposing the rest of the app as public edit routes.
- Learners can open classroom links while logged out or logged in. Classroom experiences always open in **Present Mode**, never in authoring mode.
- Analytics events created through classroom links are tagged with:
  - `classroom_id`
  - `classroom_name`
  - `share_slug`
  - classroom source metadata in the analytics payload
- The project analytics dashboard now includes a **Classroom Comparison** section so creators can compare sessions, completion rate, average time, hotspot interactions, reflections, and top insight zone across groups.
- General public Explore traffic is still grouped separately as `General / Explore`.
- Classroom analytics remain owner-only for viewing. Public and guest learners can contribute events through active classroom links, but they cannot read analytics or manage classroom links.
- To apply the classroom SQL in Supabase:
  1. Open the Supabase dashboard.
  2. Open **SQL Editor**.
  3. Paste the contents of `supabase/migrations/create_project_classrooms.sql` and run it.
  4. Paste the contents of `supabase/migrations/add_classroom_context_to_analytics.sql` and run it.
  5. Paste the contents of `supabase/migrations/fix_classroom_project_loader_rpc.sql` and run it if your database was created before the classroom loader RPC used the `classroom_slug` parameter.
  6. Confirm the `project_classrooms` table exists, the RPC `get_classroom_project_by_slug` exists, and RLS is enabled.
  7. Open a saved project from the signed-in profile panel, create one or more classroom links, and use those URLs to compare learner engagement by group.
- Troubleshooting classroom creation:
  1. Apply `supabase/migrations/create_project_classrooms.sql`.
  2. Confirm `public.project_classrooms` exists.
  3. Confirm you are logged in with the same Supabase user that owns the project.
  4. Confirm the project is already saved to your account.
  5. Confirm the classroom RLS policies and grants have been applied.
  6. If creation still fails, open the browser console and check the `[classrooms]` error log for the exact Supabase `message`, `details`, `hint`, and `code`.
- Useful verification SQL:
  ```sql
  select id, user_id, title, status
  from public.projects
  where user_id = auth.uid();

  select id, project_id, owner_user_id, name, share_slug
  from public.project_classrooms
  limit 20;
  ```

## What Works Now
- One in-memory project with multiple scenes
- Editable project metadata (name, objective, subject / domain, target age / grade band, author / organization)
- Active scene switching from sidebar
- Scene CRUD: add, select, rename, update panorama URL/path, delete (minimum one scene enforced)
- 360 image scene rendering via `pannellum` for the active scene
- Hotspot CRUD scoped to the active scene only
- Optional hotspot destination links (`targetSceneId`) for scene-to-scene navigation
- Hotspot types: `info`, `sceneLink`, `externalLink`, `image`, `multipleChoice`, `reflection`
- Clicking a linked hotspot switches to destination scene
- External-link hotspots open URLs in a new tab
- Image hotspots open a lightweight image preview modal
- JSON export/import for local persistence (including hotspot scene links)
- Export Presentation Package flow for a bounded static pilot bundle
- Local autosave/restore using browser `localStorage`
- Local image uploads for scene panoramas and image hotspots (embedded as Data URLs)
- Global Edit Mode / Presentation Mode flow for polished immersive viewing
- Guided onboarding card for first-time or blank-project flows
- Signed-in individual profile panel with avatar URL, bio, and a saved-experience grid
- Starter templates: Blank Tour, Museum Exhibit, Lesson Module, Photo Story

## AI-Operable Experience Schema
- Projects now include structured educational metadata for `projectObjective`, `targetAgeOrGradeBand`, and `subjectOrDomain`, alongside the legacy description and author fields.
- Insight zones preserve the existing working hotspot types while adding normalized metadata for AI-assisted learning design:
  - `zoneType`
  - `zoneIntent`
  - `difficulty`
  - `interactionType`
  - `completionLogic`
  - `feedbackRewardState`
- Existing hotspot types map into this layer instead of being replaced. For example, `multipleChoice` maps to a question zone with answer-oriented intent, while `sceneLink` maps to a navigation zone.
- Import validation fills safe defaults for older projects that do not yet include the new fields, so legacy image-scene projects continue to load.
- The schema is intended to make future AI generation safer and more explicit: agents can draft projects, align scenes and zones to objectives, assign difficulty, choose interactions, and plan feedback without guessing from free text alone.

## AI-Assisted 360 Scene Generation
- **Active Scene Details** provides Regenerate, Improve, and Back controls. Improve opens a local selection workspace; targeted AI editing remains disconnected until a later phase.
- In Improve, use Navigate to rotate or zoom the 360 view, then Brush, Rectangle, or Lasso to mark a region. Panorama Map shows the same selection on the unwrapped image. Review requires both a selection and a change prompt and can download a full-resolution PNG mask; opaque white pixels are selected and transparent pixels are preserved. Nothing is sent to an editing API or applied to the scene in this phase.
- The frontend sends prompts to `POST /api/generate-360-scene`; the OpenAI API key stays server-side in `OPENAI_API_KEY`.
- Before image generation, the backend now plans a panorama-specific production brief from the user prompt to better target immersive 360 output.
- Image generation now defaults to `gpt-image-2` and targets a true `2:1` equirectangular panorama request size when that model path supports it.
- Initial generation stores the original prompt, latest prompt, image reference, actual generation model, timestamp, and initial revision on the scene. Older scenes remain compatible and gain a baseline revision when first regenerated.
- Regenerate starts with the original prompt, allows edits, and previews a new panorama before Accept or Discard. Accept preserves Insight Zones and warns that their positions may need review. Back restores the parent revision without generating a new image; generating after Back creates a branch rather than deleting history.
- Accepted revision images are stored as immutable, private Supabase Storage objects. Project JSON retains only the existing active panorama data URL plus revision references, rather than embedding every panorama. A prior image is preloaded for the owner before Back becomes available.
- To enable revision acceptance, run `supabase/migrations/create_scene_revision_storage.sql` in the Supabase SQL Editor. It creates the private `scene-revisions` bucket with owner-only insert/read policies. If an existing bucket with that name is public, make it private before applying the migration. No service-role key is required in the browser.
- If Storage is unavailable, the preview stays open and the active scene is unchanged. Previously saved projects and initial guest generation still work without the bucket. Revision objects are not automatically deleted when a project is deleted.
- Published and classroom experiences continue using the active panorama as before; private revision images are only available to their owner. Saving another creator's experience as a copy starts a separate revision history from the copy's active image. Exported project JSON references private revision media and requires the owning account to restore earlier versions.
- The existing local draft still stores the active panorama in browser localStorage, which has size limits; very large images may exceed that browser quota.
- Generated scenes are requested as seamless equirectangular 360 panoramas with exact `2:1` intent, high detail, no people, and no text, logos, or watermarks baked into the image.
- Generated scenes now also pass through backend panorama normalization, seam scoring, and cautious seam-blending repair when needed before they are returned to the editor.
- Final generated panoramas are normalized to an exact `2:1` output before the editor loads them, and `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_SIZE` can override the backend defaults when needed.
- For developer diagnostics only, `POST /api/generate-360-scene` also accepts optional request fields like `{ "debug": true, "plannerMode": "planner" }` or `{ "debug": true, "plannerMode": "static" }` to compare planner-assisted and static prompt generation without changing the normal editor flow.
- This workflow only generates scene media. Hotspot placement, insight-zone editing, project storage, and image-scene behavior remain part of the existing editor workflow.
- For local end-to-end generation, run the project through Vercel's dev/deployment environment so `/api/generate-360-scene` is available alongside the Vite app.

## UI Layout + Design System
- Product-style layout with clear zones: header, left sidebar, viewer area, and bottom hotspot editor panel.
- Edit Mode now uses a more immersive HUD-style product frame on desktop/tablet: the panorama acts as the dominant workspace surface, while the left navigation rail and right contextual panel float over it as frosted foreground controls.
- The layout is now responsive across desktop, tablet, and phone sizes. On smaller screens, the rail collapses into a horizontal touch-friendly navigator and the contextual panel stacks below the viewer for easier mobile editing.
- On phone-width screens, the layout now shifts into a mobile-first fullscreen HUD: the panorama stays dominant, the top bar overlays the scene, compact context cards sit beneath it when needed, and the primary section navigation moves into a bottom control bar with zoom/navigation widgets floating just above it.
- Card-based sections with rounded corners, soft shadows, and consistent spacing.
- Theme tokens applied in CSS (`#F6F7FB` background, `#FFFFFF` cards, `#E6E8EF` borders, `#7C6CFF` accent).
- Reusable button hierarchy:
  - Primary (accent gradient, pill shape)
  - Secondary (neutral fill + subtle border)
- Header branding uses the Udēēsa logo from `public/branding/udeesa-logo.png` (`/branding/udeesa-logo.png` in the app).
- Native panorama compass and zoom controls are visually reskinned to match the HUD theme while keeping their built-in behavior, including a stylized futuristic wireframe-globe compass in the lower-right.
- Styling changes are cosmetic; editor logic and data behavior remain unchanged.

## Immersive Edit Mode
- Edit Mode now keeps the panorama viewer dominant and moves authoring controls into frosted overlay panels.
- The left side now works as a persistent navigation rail for `Project`, `Scenes`, `Details`, and `Insight Zones`, while the right side acts as the main contextual workspace.
- On desktop and tablet, both navigation and contextual editing surfaces float over the 360 scene so the panorama remains the visual background canvas of the editor.
- The header, scene title, viewer controls, and contextual surfaces now share a darker blurred-glass HUD treatment with higher-contrast light text so the editor chrome feels unified while staying secondary to the panorama.
- This refactor is aimed at clearer authoring, stronger information hierarchy, and better classroom facilitation during localized learning activities.
- The left overlay stack now sits lower so it stays clear of the `Your XR Media` heading and viewer zoom controls.
- Overlay cards appear in this pilot-focused order: `Project`, `Scenes`, `Active Scene Details`, and `Insight Zones (Active Scene)`.
- All overlay panels start closed by default for a cleaner first impression.
- A first-time guided walkthrough now starts automatically in a deterministic sequence, highlights each overlay section step-by-step, and then opens the Scene Library as the next guided step.
- The selected hotspot editor appears as an anchored frosted popover near the selected insight zone, with an in-view fallback placement on tighter layouts.
- `Project` now combines save state, project metadata, `Reset Local Draft`, and the primary project actions: `Start Guided Tour`, `Select a Scene`, `Export Project`, and `Present Project`.
- On a fresh blank editor start, a creation-first onboarding layer appears before the walkthrough so users can generate a scene or open the Scene Library first.
- After a scene is generated or selected, the editor reveals the immersive workspace and then starts the guided walkthrough automatically.
- `Select a Scene` can always be used later to reopen that local scene library and apply a curated panorama to the active scene.
- Panorama swaps show a lightweight immersive loading layer while the new scene media comes in.
- The same immersive loading treatment is used across Edit Mode and Presentation Mode, with the message `Composing your immersive environment...`.
- Presentation Mode remains cleaner and does not show the full authoring overlays.

## Quick Editor Workflow
1. Start with the starry-night starter scene or use **Select a Scene** for one of the predefined pilot environments.
2. Add or select a scene in the sidebar.
3. Fill in project metadata in **Project**.
4. Set or upload the scene panorama in **Active Scene Details**.
5. Click **Add Insight Zone**, then click in the panorama to place it visually.
6. Select an insight zone to edit its title, body, type, and destination behavior.
7. Optionally set a **Destination Scene** to create navigation hotspots.
8. Use **Move Selected Hotspot**, then click in the panorama to reposition it.
9. Use **Cancel Placement** any time while placement/move mode is active.
10. Export the project JSON when ready.

## Onboarding + Templates
- The sidebar shows a **Getting Started** card for blank/first-time projects with a short step-by-step flow.
- Use **New Project From Template** to quickly start with prefilled scenes/content:
  - `Blank Tour`: one starter scene with the starry-night panorama.
  - `Museum Exhibit`: two linked exhibit scenes with starter info hotspots.
  - `Lesson Module`: one teaching scene with sample info + external link hotspot.
  - `Photo Story`: three-scene story path with basic scene-link progression.
- Templates stay fully editable and work with autosave, uploads, preview mode, and JSON export/import.

## Edit Mode vs Presentation Mode
- **Edit Mode** shows the full authoring interface: the combined project panel, scenes/hotspots controls, and hotspot editor.
- **Presentation Mode** acts like a lightweight immersive viewer with reduced editor chrome, a taller panorama surface for pilot demos, overlaid metadata and app controls, and a stronger cinematic first-entry reveal into the opening scene.
- Presentation Mode is optimized for phone/tablet viewing with touch-friendly progress cards, readable learning-goal content, and mobile-sized overlays for info, image, and question interactions.
- Reflection insight zones open a learner-facing writing prompt in Presentation Mode and can collect a session-local written response.
- Use **Present Project** to enter presentation mode quickly, then **Return to Edit Mode** when done.
- Switching modes does not lose project data; current scene stays active.
- A subtle "Tap hotspots to explore" hint appears for new viewers and can be dismissed.
- Presentation Mode also shows a session-based `Activity Progress` overlay that tracks unique insight zones found in the current session.
- If a scene includes multiple-choice questions, Presentation Mode shows a per-scene score beneath the progress bar.

### Presentation Hotspot Behavior
- `info`: opens a cleaner reading-focused modal with title and body.
- `sceneLink`: navigates to destination scene.
- `externalLink`: opens URL in a new tab.
- `image`: opens an image viewer modal with title and optional caption pulled from the hotspot body.
- `reflection`: opens a writing prompt with a textarea and counts as completed after the learner submits a response.

### Session Progress
- Each unique insight zone activated in Preview / Presentation Mode counts as `1` point.
- Re-clicking the same zone does not add more points.
- Total available points equal the total number of insight zones in the current project.
- Progress is session-based only for now, so it resets on refresh or a new browser session.
- Multiple-choice questions also record one answer per question per session and update the active scene score.
- The completion overlay appears after all insight zones have been discovered and all multiple-choice questions have been answered in the current session.

### Marker Visual Legend
- `info`: white marker with `i`.
- `sceneLink`: purple orb with a subtle world/grid feel.
- `externalLink`: purple glowing dot.
- `image`: white glowing dot.
- `multipleChoice`: uses the baseline marker style in the viewer and opens a frosted question modal in Presentation Mode.
- `reflection`: uses a violet-tinted marker and opens a frosted writing modal in Presentation Mode.
- Selected hotspots show a stronger ring/glow state for easier tracking.

Placement tip: click and release without dragging to place/move at the intended point.

Hotspot marker note: the viewer now uses a minimal native pannellum marker class (no custom tooltip anchor DOM) to keep marker placement aligned to the true hotspot coordinate. A `PANNELLUM_HOTSPOT_DEBUG` toggle is available in `PanoramaViewer.tsx` for coordinate diagnostics.

## Starter Panorama + Scene Library Assets
The starter project now opens with:
- `public/scene-library/starry-night-moon.jpg`

The predefined scene picker expects seven local panoramas under:
- `public/scene-library/`

Suggested files:
- `starry-night-moon.jpg`
- `The Construction Site.jpg`
- `The Village Road.jpg`
- `The Water Processing Plant.jpg`
- `The Forge.jpg`
- `The Refinement Factory.jpg`
- `The Fabrication Lab.jpg`
- `The Global Classroom.jpg`

If a scene points to a missing path, the viewer shows an error note. Place an equirectangular image at that path and refresh.

## Viewer Lifecycle Note
- The Pannellum viewer is initialized only when the active scene panorama URL changes.
- Hotspot edits and selection changes sync markers without rebuilding the viewer instance.
- React Strict Mode remains enabled; in development, React may mount/unmount twice on first render by design.

## How To Create A Linked Tour
1. Create at least two scenes.
2. Add a hotspot in scene A.
3. Select that hotspot and set `Destination Scene` in the hotspot editor.
4. Click the hotspot in the panorama viewer to navigate to the linked scene.
5. Optionally create return links from scene B back to scene A.

If a scene is deleted, any hotspot links pointing to that scene are cleared automatically.

## Export / Import Notes
- `Export Project` downloads current in-memory state with a sanitized project-name filename when possible (for example, `my-xr-project.json`).
- If the project name is empty after sanitization, export falls back to `project.json`.
- `Import Project` accepts a `.json` file and replaces current in-memory state after validation.
- Invalid JSON syntax or malformed structure shows an on-screen error.

## Presentation Package Export
- `Export Presentation Package` downloads three files for one curated pilot project:
- `*-index.html`: a presentation-oriented static viewer entry point
- `*-project.json`: the current project data
- `*-README.txt`: quick local review and hosting instructions
- Keep the exported files together in the same folder.
- For local review, serve that folder through a simple static server such as `python3 -m http.server` or `npx serve`.
- For bounded static hosting, upload the exported files together to a host such as GitHub Pages.
- The exported presentation opens directly in viewer mode and keeps hotspot behaviors for `info`, `image`, `sceneLink`, and `externalLink`.
- Current limitations:
- this is a lightweight pilot package for one project at a time
- it is not a full publishing platform
- large embedded Data URL assets can make the exported JSON file large
- the exported viewer currently loads pannellum from a CDN, so hosted or network-connected use is expected

## Local Autosave
- The editor autosaves the full project to browser `localStorage` shortly after changes.
- On load, the app restores the most recent valid local draft automatically.
- If local draft JSON is corrupted or invalid, it is ignored and the app falls back safely to the starter project.
- The sidebar shows local save state: `Saved locally`, `Unsaved changes`, or `Restored local draft`.
- `Reset Local Draft` remains available from `Project` and clears the local draft after confirmation.
- Logged-in users can also use **Save to Account** and the signed-in **Profile** experience grid for Supabase-backed cloud storage. Local draft data is still preserved in the browser, including guest-created preview scenes that can continue into edit mode after login.

## Local Uploads (360 Images + Image Hotspots)
- In **Active Scene Details**, use **Upload Panorama** to choose a 360 image from your computer.
- 360 video scenes are not enabled in this image-focused slice. Video can be revisited later once the rendering path is ready.
- In **Active Scene Details**, use **Capture New Scene** to open the device camera when supported and fall back to image selection elsewhere, creating a brand-new scene inside the existing authoring flow.
- On phone-sized devices, **Camera AR Preview** opens a lightweight live-camera mode with floating screen-space insight-zone markers over the feed.
- For `image` hotspots, use **Upload Image** in the hotspot editor.
- Uploads are converted to Data URLs and stored directly inside project data.
- Because assets are embedded, autosave restore and JSON export/import preserve uploaded files.
- Large image uploads can noticeably increase local draft size and exported JSON file size.
- Manual URL/path fields remain available as a fallback.
- This capture flow is a lightweight mobile bridge into scene authoring, not full AR capture, stitching, or world tracking.
- The AR preview is also lightweight by design: it uses browser camera access plus screen-space overlay markers, not persistent world anchoring or device-specific AR frameworks.

## Hotspot Types
- `info`: standard insight annotation.
- `sceneLink`: navigates to another scene on click (`targetSceneId`).
- `externalLink`: opens an external URL in a new browser tab (`url`).
- `image`: opens a lightweight image preview (`imageUrl`).
- `multipleChoice`: opens a question modal in Presentation Mode and tracks one scored answer per session (`questionPrompt`, `answerOptions`, `correctAnswerIndex`, optional `feedbackText`).

### Example JSON (linked hotspots)
```json
{
  "id": "project-tour",
  "name": "Simple Linked Tour",
  "projectObjective": "Help learners navigate a simple two-scene gallery and notice key details.",
  "targetAgeOrGradeBand": "General learners",
  "subjectOrDomain": "Museum education",
  "activeSceneId": "scene-lobby",
  "scenes": [
    {
      "id": "scene-lobby",
      "name": "Lobby",
      "mediaType": "image",
      "panoramaUrl": "/sample-panorama.jpg",
      "hotspots": [
        {
          "id": "h-lobby-1",
          "type": "sceneLink",
          "zoneType": "navigation",
          "zoneIntent": "navigate",
          "difficulty": "introductory",
          "interactionType": "navigateScene",
          "completionLogic": "navigated",
          "feedbackRewardState": { "rewardType": "none" },
          "title": "Go To Gallery",
          "body": "Move to the gallery scene.",
          "yaw": 15.2,
          "pitch": -2.3,
          "targetSceneId": "scene-gallery"
        }
      ]
    },
    {
      "id": "scene-gallery",
      "name": "Gallery",
      "mediaType": "image",
      "panoramaUrl": "/sample-panorama.jpg",
      "hotspots": [
        {
          "id": "h-gallery-1",
          "type": "sceneLink",
          "zoneType": "navigation",
          "zoneIntent": "navigate",
          "difficulty": "introductory",
          "interactionType": "navigateScene",
          "completionLogic": "navigated",
          "feedbackRewardState": { "rewardType": "none" },
          "title": "Back To Lobby",
          "body": "Return to lobby.",
          "yaw": -40.1,
          "pitch": 3.7,
          "targetSceneId": "scene-lobby"
        },
        {
          "id": "h-gallery-2",
          "type": "image",
          "zoneType": "media",
          "zoneIntent": "discover",
          "difficulty": "introductory",
          "interactionType": "viewImage",
          "completionLogic": "viewed",
          "feedbackRewardState": {
            "rewardType": "acknowledgement",
            "message": "Image insight viewed."
          },
          "title": "Art Note",
          "body": "This one is info-only.",
          "yaw": 65.8,
          "pitch": 11.9,
          "imageUrl": "https://example.com/art-note.jpg"
        }
      ]
    }
  ]
}
```

## Out of Scope in This Slice
- Drag-and-drop/advanced placement UX
- 360 video scene playback
- Backend/auth/payments/AI integrations
- 3D hotspot types
