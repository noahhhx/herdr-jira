{ pkgs, ... }:

{
  # Node for npm, esbuild and tsc. Versions of those come from package-lock.json.
  languages.javascript = {
    enable = true;
    npm.enable = true;
    npm.install.enable = true;
  };

  # MkDocs and mike for the docs site. requirements-docs.lock (from scripts/docs-lock) is also what CI installs.
  languages.python = {
    enable = true;
    venv.enable = true;
    venv.requirements = ./requirements-docs.lock;
  };

  # jq: scripts/dev-load parses herdr-app JSON. zip: scripts/release-assets.
  # imagemagick: scripts/docs-shots crops the screenshots.
  packages = [ pkgs.jq pkgs.zip pkgs.imagemagick ];

  enterTest = ''
    npm run build
    npm test
  '';
}
