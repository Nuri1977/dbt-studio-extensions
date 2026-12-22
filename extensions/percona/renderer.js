// UI half of the Percona Server for MySQL extension: the tile, form and
// icon of a Percona Server connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.percona',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'percona',
      displayName: 'Percona Server for MySQL',
      aliases: ['percona-server', 'percona-mysql', 'percona-server-mysql'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A plain database tile drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlBlcmNvbmEgU2VydmVyIGZvciBNeVNRTDwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzZBM0ZCNSIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PGVsbGlwc2UgY3g9IjEyIiBjeT0iNSIgcng9IjYiIHJ5PSIyIi8+PHBhdGggZD0iTTYgNXYzLjVjMCAxLjEgMi43IDIgNiAyczYtLjkgNi0yVjUiLz48L2c+PHRleHQgeD0iMTIiIHk9IjE5LjUiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjcuNSIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+UFM8L3RleHQ+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "The server name or address. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "3306 by default"},
      {"name": "username", "label": "User", "required": true, "helperText": "root on a new server"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password (caching_sha2_password or mysql_native_password)"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "percona",
            "host": "localhost",
            "port": 3306,
            "username": "root",
            "password": "",
            "database": "",
            "ssl": false,
            "trustServerCertificate": false,
            "allowPublicKeyRetrieval": false
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    // Percona Server has no schemas inside a database: dbname and schema are
    // both the database.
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
        const fields = { dbname: conn.database, schema: conn.database };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'percona',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 3306,
      username: String(form.username || '').trim(),
      database: String(form.database || '').trim(),
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
      allowPublicKeyRetrieval: Boolean(!form.ssl && form.allowPublicKeyRetrieval),
    });

    // The Check server answer, one line per part. A part the login could
    // not read says so instead of guessing.
    const onOff = (value) => (value === null || value === undefined ? 'could not read' : value ? 'on' : 'off');
    const describeInfo = (info) => {
      const lines = [];
      lines.push(info.percona ? `${info.comment} (${info.version})` : `${info.version} ${info.comment}: not Percona Server, the Percona features below are missing`.trim());
      if (info.threadPool) {
        lines.push(`Thread pool: ${info.threadPool.on ? `on (${info.threadPool.size || '?'} groups)` : `off (${info.threadPool.handling})`}`);
      } else lines.push('Thread pool: could not read');
      lines.push(`User statistics (userstat): ${onOff(info.userstat)}`);
      if (!info.audit) lines.push('Audit log: could not read');
      else if (!info.audit.plugin) lines.push('Audit log: off');
      else {
        const detail = [info.audit.policy && `policy ${info.audit.policy}`, info.audit.handler && `to ${info.audit.handler}`].filter(Boolean).join(', ');
        lines.push(`Audit log: on (${info.audit.plugin}${detail ? `, ${detail}` : ''})`);
      }
      if (info.masking === null || info.masking === undefined) lines.push('Data masking: could not read');
      else if (!info.masking) lines.push('Data masking: off');
      else lines.push(`Data masking: on (${info.masking}${info.maskingFunctions ? `, ${info.maskingFunctions} functions` : ''})`);
      if (!info.keyring) lines.push('Keyring: could not read');
      else lines.push(info.keyring.length ? `Keyring: ${info.keyring.join(', ')}` : 'Keyring: none loaded');
      lines.push(`MyRocks engine: ${info.myrocks === null || info.myrocks === undefined ? 'could not read' : info.myrocks ? 'available' : 'not installed'}`);
      lines.push(`Performance Schema: ${onOff(info.performanceSchema)}`);
      if (info.compressionDictionaries !== null && info.compressionDictionaries !== undefined) {
        lines.push(`Compression dictionaries: ${info.compressionDictionaries}`);
      }
      return lines;
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const PerconaForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "percona" ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);
      const [checking, setChecking] = React.useState(false);
      const [info, setInfo] = React.useState(null);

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
              : { severity: 'error', text: "Percona Server did not answer." },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setInfo(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          if (field === 'ssl' && checked) next.allowPublicKeyRetrieval = false;
          return next;
        });
      };

      const toSave = () => normalize(form);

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

      // Asks the main half for the databases.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("percona:list-databases", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      // Asks the main half which Percona Server features are on.
      const checkServer = async () => {
        if (!ipc) return;
        setChecking(true);
        setStatus(null);
        setInfo(null);
        try {
          const answer = await ipc.invoke("percona:server-info", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not check the server: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setInfo(describeInfo(answer.info));
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not check the server: ${(error && error.message) || error}` });
        } finally {
          setChecking(false);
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

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["database"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "Percona Server has no schemas inside a database: dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "Percona Server Connection",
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
            { key: "database-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "database",
                    select: true,
                    label: "Database",
                    value: current || '',
                    onChange: set("database"),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "database",
                  label: "Database",
                  value: current || '',
                  onChange: set("database"),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-databases",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List databases",
            ),
          ),
          h(Mui.FormControlLabel, {
            key: "ssl",
            label: "Use TLS (Percona Server makes its own certificate)",
            control: h(Mui.Checkbox, { checked: Boolean(form["ssl"]), onChange: toggle("ssl"), size: 'small' }),
          }),
          form["ssl"] &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          !form["ssl"] &&
            h(Mui.FormControlLabel, {
              key: 'allowPublicKeyRetrieval',
              label: 'Allow public key retrieval (caching_sha2_password without TLS)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.allowPublicKeyRetrieval),
                onChange: toggle('allowPublicKeyRetrieval'),
                size: 'small',
              }),
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt also needs the dbt-mysql adapter (Settings > dbt Core).",
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          info &&
            h(
              Mui.Alert,
              { key: 'info', severity: 'success' },
              ...info.map((line, index) => h(Mui.Typography, { key: `info-${index}`, variant: 'body2' }, line)),
            ),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || !required,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'check-server',
                type: 'button',
                variant: 'outlined',
                onClick: checkServer,
                disabled: !ipc || checking || !required,
              },
              checking ? 'Checking...' : 'Check server',
            ),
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
            accentColor: "#6A3FB5",
            Form: PerconaForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 3306}/${conn.database || ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => (field === 'dbname' || field === 'schema' ? conn.database || '' : ''),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, describeInfo },
    };
  },
);
