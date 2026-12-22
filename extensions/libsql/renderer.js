// UI half of the libSQL and Turso extension: the tile, form and icon of a
// libSQL connection. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.libsql',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for a libSQL
    // server, so the connection has no dbt profile.
    const descriptor = {
      type: 'libsql',
      displayName: 'libSQL and Turso',
      aliases: ['turso', 'sqld', 'libsql-server'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'sqlite',
    };

    const DEFAULT_URL = 'http://localhost:8080';

    // A plain tile with the letters LS drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+bGliU1FMIGFuZCBUdXJzbyAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjNDU1QTY0Ii8+PHJlY3QgeD0iMjgiIHk9Ijg4IiB3aWR0aD0iNzIiIGhlaWdodD0iOCIgcng9IjQiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zNSIvPjxyZWN0IHg9IjI4IiB5PSIxMDAiIHdpZHRoPSI0MCIgaGVpZ2h0PSI4IiByeD0iNCIgZmlsbD0iI2ZmZmZmZiIgZmlsbC1vcGFjaXR5PSIwLjM1Ii8+PHRleHQgeD0iNjQiIHk9IjcyIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI0OCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+TFM8L3RleHQ+PC9zdmc+Cg==';

    const emptyConnection = (name) => ({
      type: 'libsql',
      name: name || '',
      url: DEFAULT_URL,
      token: '',
      showSystemTables: false,
    });

    // Is the URL a Turso database (which needs an auth token)?
    const isTurso = (url) => /\.turso\.io(:\d+)?(\/|$)/i.test(String(url || '').trim());

    // An auth token pasted in the URL (?authToken=...) moves to its field.
    const normalize = (form) => {
      let url = String(form.url || '').trim();
      let token = String(form.token || '').trim().replace(/^Bearer\s+/i, '');
      const match = /[?&]authToken=([^&#]+)/.exec(url);
      if (match) {
        if (!token) {
          try {
            token = decodeURIComponent(match[1]);
          } catch {
            token = match[1];
          }
        }
        url = url.replace(/\?.*$/, '');
      }
      return { ...form, type: 'libsql', url: url.replace(/\/+$/, ''), token, showSystemTables: Boolean(form.showSystemTables) };
    };

    // Puts the auth token in Studio's keystore (db-token-<name>), the way
    // Studio's own forms do on save; an empty token removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const token = conn.token == null ? '' : String(conn.token);
      if (token && secure.setDatabaseToken) await secure.setDatabaseToken(token, conn.name);
      else if (!token && secure.deleteDatabaseToken) await secure.deleteDatabaseToken(conn.name);
    };

    // Set by activate: how the form asks the main half for the tables.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const LibsqlForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'libsql' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [listing, setListing] = React.useState(false);
      const [showAdvanced, setShowAdvanced] = React.useState(() => Boolean(saved && (saved.token || isTurso(saved.url))));
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'The server did not answer SELECT 1.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
        if (field === 'url' && isTurso(value)) setShowAdvanced(true);
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the token: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the tables and views of the database.
      const listTables = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('libsql:list-tables', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list tables: ${(answer && answer.error) || 'no answer'}` });
          } else {
            const server = answer.version ? ` (${answer.version})` : '';
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Tables${server}: ${answer.items.join(', ')}` : `The database has no tables yet${server}.`,
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list tables: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const turso = isTurso(form.url);
      const reachable = Boolean(String(form.url || '').trim()) && (!turso || Boolean(String(form.token || '').trim()) || /authToken=/.test(String(form.url)));

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'libSQL and Turso Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          h(Mui.TextField, {
            key: 'url',
            label: 'Database URL',
            value: form.url,
            onChange: set('url'),
            size: 'small',
            required: true,
            helperText: 'Turso: libsql://<database>-<organization>.turso.io (turso db show --url <database>). A libSQL server (sqld): http://localhost:8080',
          }),
          h(
            Mui.Button,
            {
              key: 'list-tables',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listTables,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List tables',
          ),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced
            ? [
                h(Mui.TextField, {
                  key: 'token',
                  label: 'Auth token',
                  type: 'password',
                  value: form.token || '',
                  onChange: set('token'),
                  size: 'small',
                  required: turso,
                  helperText: turso
                    ? 'Turso needs a database token: turso db tokens create <database>, or the Turso web app'
                    : 'Only for a sqld started with JWT keys (--auth-jwt-key-file). Leave empty otherwise',
                }),
                h(Mui.FormControlLabel, {
                  key: 'showSystemTables',
                  label: 'Show system tables in the Data tree (sqlite_..., libsql_...)',
                  control: h(Mui.Switch, {
                    checked: Boolean(form.showSystemTables),
                    onChange: (event) => setForm((previous) => ({ ...previous, showSystemTables: event.target.checked })),
                    size: 'small',
                  }),
                }),
              ]
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to the database over libSQL\'s HTTP API (Hrana over HTTP), with no driver to install. Queries are SQLite SQL; several statements in one run share one connection. Stop ends the running statement. There is no dbt adapter for a libSQL server, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#455A64',
            Form: LibsqlForm,
            listDetails: (conn) => String(conn.url || DEFAULT_URL).replace(/\?.*$/, ''),
            // No dbt profile, so no fields to set before dbt runs.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, isTurso },
    };
  },
);
