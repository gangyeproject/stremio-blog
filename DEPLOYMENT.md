# Production source and deployment

The production Vercel project is `bagazis-projects/stremio-blog`. Both the Strapi and publisher deployment hooks rebuild `main` in `gangyeproject/stremio-blog`.

All production frontend changes must be committed and pushed to this branch. A local CLI upload alone is temporary: the next addon publication rebuilds the repository and replaces the uploaded version.

Run `npm test` and `npm run build` before pushing. The build checks that the setup hub, share and import pages exist, their browser scripts are included, and these account tools contain no advertising scripts. A failed check blocks the deployment.

After a change, verify `/blog/config`, `/blog/config/share`, `/blog/config/import`, `/blog/submit-addon` and `/blog/addons` through `stremioaddonmanager.org`. For deployment-flow changes, trigger the existing publisher hook once and verify the same pages again. This rebuild requires no new addon or CMS edits.

Keep credentials in Vercel or the existing server environment. Never commit `.env*`, `.vercel`, API tokens or deployment hook URLs.
