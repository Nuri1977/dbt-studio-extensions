// UI half of the Exasol extension: the tile, form and icon of an Exasol
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.exasol',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'exasol',
      displayName: 'Exasol',
      aliases: ['exa'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'exasol',
    };

    // Exasol's logo (the Exasol wordmark; Exasol has no separate mark), from
    // Apache Superset's set of database logos (github.com/apache/superset),
    // padded to a 256 px square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZlcnNpb249IjEuMSIgd2lkdGg9IjEwMjQiIGhlaWdodD0iMjU2IgogICAgIHZpZXdCb3g9Ii0xLjIzNTk3ODk3IC0xLjIzNTk3ODk3IDE3NC45MTcyNjc5NCA0My42NzEyNTY5NCIgY2xhc3M9ImxvZ28iPgogICAgPHBhdGggZD0iTSAwLDRlLTUgViA0MC41MTE3NiBIIDI1LjE2MjEgViAzNC4xNzk3MyBIIDcuMzU5MzcgViAyMy4yODEyOSBIIDIwLjk5ODA0IFYgMTYuOTQ3MyBIIDcuMzU5MzcgViA2LjMzNDAyIEggMjQuMjUgViA0ZS01IFogbSAxNjEuMjAzMTIsMCB2IDMxLjQ0MTQgYyAwLDguMzMwNjcgNC45NjQzMiw5LjM1NTQ3IDguOTU4OTksOS4zNTU0NyAxLjE5ODY3LDAgMi4yODMyLC0wLjE3MTg3IDIuMjgzMiwtMC4xNzE4NyB2IC02LjMzMjAzIGMgMCwwIC0wLjUxNDY1LDAuMDU2NiAtMS4wODM5OCwwLjA1NjYgLTEuODg0LDAgLTIuOTY4NzUsLTAuNzk4MTQgLTIuOTY4NzUsLTMuOTk0MTQgViAwIFogTSAxMDkuNzM2MzMsMTAuNzI2NiBjIC02LjI3NzM0LDAgLTExLjEyNjk1LDMuMTM5MjEgLTExLjEyNjk1LDguNTYwNTUgLTFlLTUsOS4zNTYgMTQuMTUwMzksOC43ODU3MSAxNC4xNTAzOSwxMy4xMjMwNCAwLDEuNzEyIC0xLjc2ODk0LDIuNjI1IC0zLjgyMjI3LDIuNjI1IC00LjczNiwwIC03LjkzMzU5LC0zLjE5NTMxIC03LjkzMzU5LC0zLjE5NTMxIGwgLTMuMzA4Niw1LjA3NjE3IGMgMCwwIDQuMDUwMjEsNC4yODEyNSAxMS4yOTY4OCw0LjI4MTI1IDYuOTA0LDAgMTEuMTI4OSwtMy44Nzk4IDExLjEyODksLTguNzMwNDcgMCwtOS4zNTg2NiAtMTQuMTUyMzQsLTguODQzMTcgLTE0LjE1MjM0LC0xMi45NTExNyAwLC0xLjgyOCAxLjgyNDk4LC0yLjYyNSAzLjcwODk4LC0yLjYyNSA0LjQ0OTM0LDAgNy4xMzI4MiwyLjUwOTc3IDcuMTMyODIsMi41MDk3NyBsIDIuNjgxNjQsLTUuMzYzMjggYyAwLDAgLTMuMTk0NTMsLTMuMzEwNTUgLTkuNzU1ODYsLTMuMzEwNTUgeiBtIDMwLjAxMTcyLDAuMDAyIGMgLTguODQ0LDAgLTE1Ljk3NjU3LDYuMzMzMDQgLTE1Ljk3NjU3LDE1LjIzNDM3IDAsOC45NTg2NyA3LjEzMzgzLDE1LjIzNjMzIDE2LjAzNTE2LDE1LjIzNjMzIDguODQ0LDAgMTUuOTc0NjEsLTYuMjc3NjYgMTUuOTc0NjEsLTE1LjIzNjMzIDAsLTguOTAxMzMgLTcuMTMxODcsLTE1LjIzNDM3IC0xNi4wMzMyLC0xNS4yMzQzNyB6IG0gLTYzLjcwNTA4LDAuMzU1NDcgYyAtNy43NzQ2NywwIC0xNC42MjMwNSw1Ljc5ODg1IC0xNC42MjMwNSwxNC45OTIxOSAwLDkuMTkyIDYuODQ4MzgsMTUuMDUyNzMgMTQuNjIzMDUsMTUuMDUyNzMgMy41Nzg2NywwIDcuNzczNTUsLTEuNjAzMzMgOS42ODU1NSwtNC43NSB2IDQuMTM0NzcgaCA2LjI5Mjk2IHYgLTI4LjgxMjUgaCAtNi4yOTI5NiB2IDQuMDcwMzEgYyAtMS45NzQ2NywtMy4yNjggLTYuMjMwODgsLTQuNjg3NSAtOS42ODU1NSwtNC42ODc1IHogTSA1MS4zNzUsMTEuNjUyNDMgNDUuODk4NDMsMTguODg2OCA1MC4xNTQyOSwyNC40MzU2MyA1OS44OTY0OCwxMS42NjYxIFogbSA4OC40MzE2NCw1LjIzODI4IGMgNC42Nzg2NywwIDguNjE1MjQsMy43MDgyNiA4LjYxNTI0LDkuMDcyMjYgMCw1LjQyIC0zLjkzNjU3LDkuMDcyMjcgLTguNjE1MjQsOS4wNzIyNyAtNC43MzYsMCAtOC42NzM4MywtMy42NTIyNyAtOC42NzM4MywtOS4wNzIyNyAwLC01LjM2NCAzLjkzNzgzLC05LjA3MjI2IDguNjczODMsLTkuMDcyMjYgeiBtIC02My4wMjUzOSwwLjM2MzI4IGMgNC4zMiwwIDguODg2NzIsMy4wODMwNSA4Ljg4NjcyLDguNzYxNzIgMCw1LjY3NDY3IC00LjE5NzM5LDguOTQzMzYgLTguODg2NzIsOC45NDMzNiAtNC44MTA2NywwIC04LjgyMjI3LC0zLjYzODAzIC04LjgyMjI3LC04Ljk0MzM2IDAsLTUuMzA2NjcgNC4wMTE2LC04Ljc2MTcyIDguODIyMjcsLTguNzYxNzIgeiBtIC0yNi42MjY5NiwxMC40NzY1MiAtNC4yNTU4Niw1LjU0Njg3IDUuNDc2NTcsNy4yMzQzOCA4LjUyMTQ4LC0wLjAxMTcgeiIKICAgICAgICAgIHN0eWxlPSJmaWxsOiMwMDAwMDA7ZmlsbC1vcGFjaXR5OjE7ZmlsbC1ydWxlOm5vbnplcm87c3Ryb2tlOm5vbmU7c3Ryb2tlLXdpZHRoOjEuMzMzMzMzMjUiPjwvcGF0aD4KICAgIDxwYXRoIGQ9Im0gMjkuMDQzNzMsNDAuNTEyMzIgMTEuMDg4LC0xNC40NTQ2NyAtMTEuMDM2LC0xNC4zODY2NyA4LjUxNiwwLjAwNSAxMS4wMzIsMTQuMzgxMzMgLTExLjA4NjY3LDE0LjQ1NDY3IHoiCiAgICAgICAgICBzdHlsZT0iZmlsbDojNUZDMzNCO2ZpbGwtb3BhY2l0eToxO2ZpbGwtcnVsZTpub256ZXJvO3N0cm9rZTpub25lO3N0cm9rZS13aWR0aDoxLjMzMzMzMzI1Ij48L3BhdGg+Cjwvc3ZnPgo=';

    const DEFAULT_PORT = 8563;

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'Host',
        required: true,
        helperText: 'A database node or the cluster address. Local docker-db container: localhost',
      },
      { name: 'port', label: 'Port', helperText: '8563 by default' },
      { name: 'username', label: 'User', required: true, helperText: 'sys on a new docker-db container' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'exasol for sys on a new docker-db container' },
    ];

    const emptyConnection = (name) => ({
      type: 'exasol',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: 'sys',
      password: '',
      schema: '',
      encryption: true,
      verifyCertificate: false,
      fingerprint: '',
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. Exasol has one database, so only
    // the schema is stored.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ExasolForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'exasol' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [schemas, setSchemas] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);
      const [advanced, setAdvanced] = React.useState(() =>
        Boolean(saved && (saved.fingerprint || saved.schemaFilter)),
      );

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Exasol did not answer.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: checked }));
      };

      const toSave = () => {
        const encryption = form.encryption !== false;
        return {
          ...form,
          type: 'exasol',
          host: String(form.host || '').trim(),
          port: Number(form.port) || DEFAULT_PORT,
          username: String(form.username || '').trim(),
          schema: String(form.schema || '').trim(),
          encryption,
          verifyCertificate: Boolean(encryption && form.verifyCertificate),
          fingerprint: encryption ? String(form.fingerprint || '').trim() : '',
          schemaFilter: String(form.schemaFilter || '').trim(),
        };
      };

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the schemas the user can see.
      const listSchemas = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('exasol:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setSchemas(answer.items);
            if (!answer.items.length) {
              setStatus({ severity: 'info', text: 'No schemas yet. Type a name: dbt creates the schema on its first run.' });
            }
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      // The picker needs the server and the login, not yet a schema.
      const reachable = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const required = reachable && Boolean(String(form.schema || '').trim());
      const schemaChoices = schemas.includes(form.schema) || !form.schema ? schemas : [form.schema, ...schemas];
      const schemaHelp = 'Queries start here and dbt builds models here (created on the first dbt run)';
      const encryption = form.encryption !== false;

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Exasol Connection',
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
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            schemaChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'schema',
                    select: true,
                    label: 'Schema',
                    value: form.schema || '',
                    onChange: set('schema'),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: schemaHelp,
                  },
                  ...schemaChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Schema',
                  value: form.schema || '',
                  onChange: set('schema'),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: schemaHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listSchemas,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'encryption',
            label: 'Encrypt the connection (TLS)',
            control: h(Mui.Checkbox, { checked: encryption, onChange: toggle('encryption'), size: 'small' }),
          }),
          encryption &&
            h(Mui.FormControlLabel, {
              key: 'verifyCertificate',
              label: 'Verify the server certificate (off for a self-signed certificate)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.verifyCertificate),
                onChange: toggle('verifyCertificate'),
                size: 'small',
              }),
            }),
          h(Mui.FormControlLabel, {
            key: 'advanced',
            label: 'Advanced settings',
            control: h(Mui.Switch, {
              checked: advanced,
              onChange: (event) => setAdvanced(event.target.checked),
              size: 'small',
            }),
          }),
          advanced &&
            encryption &&
            h(Mui.TextField, {
              key: 'fingerprint',
              label: 'Certificate fingerprint',
              value: form.fingerprint || '',
              onChange: set('fingerprint'),
              size: 'small',
              helperText:
                "The SHA-256 fingerprint of the server's certificate (64 hex characters). Accepts that certificate even when it is self-signed, as host/<fingerprint> does in Exasol's drivers",
            }),
          advanced &&
            h(Mui.TextField, {
              key: 'schemaFilter',
              label: 'Schemas in the Data tree',
              value: form.schemaFilter || '',
              onChange: set('schemaFilter'),
              size: 'small',
              helperText: 'Comma-separated schema names; empty shows every schema you can see',
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own. dbt also needs the dbt-exasol adapter (Settings > dbt Core).',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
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
            accentColor: '#0B3446',
            Form: ExasolForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.schema || ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['schema'],
            envFieldValue: (conn, field) => (field === 'schema' ? (conn.schema == null ? '' : String(conn.schema)) : ''),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection },
    };
  },
);
