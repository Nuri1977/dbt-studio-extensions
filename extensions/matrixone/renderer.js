// UI half of the MatrixOne extension: the tile, form and icon of a
// MatrixOne connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.matrixone',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'matrixone',
      displayName: 'MatrixOne',
      aliases: ['mo', 'matrixorigin', 'matrixone-cloud'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk1hdHJpeE9uZTwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzFGNEZEOCIvPjxnIGZpbGw9IiNGRkZGRkYiIG9wYWNpdHk9IjAuNSI+PHJlY3QgeD0iNSIgeT0iMy41IiB3aWR0aD0iMyIgaGVpZ2h0PSIzIiByeD0iMC42Ii8+PHJlY3QgeD0iMTAuNSIgeT0iMy41IiB3aWR0aD0iMyIgaGVpZ2h0PSIzIiByeD0iMC42Ii8+PHJlY3QgeD0iMTYiIHk9IjMuNSIgd2lkdGg9IjMiIGhlaWdodD0iMyIgcng9IjAuNiIvPjxyZWN0IHg9IjUiIHk9IjgiIHdpZHRoPSIzIiBoZWlnaHQ9IjMiIHJ4PSIwLjYiLz48cmVjdCB4PSIxNiIgeT0iOCIgd2lkdGg9IjMiIGhlaWdodD0iMyIgcng9IjAuNiIvPjwvZz48cmVjdCB4PSIxMC41IiB5PSI4IiB3aWR0aD0iMyIgaGVpZ2h0PSIzIiByeD0iMC42IiBmaWxsPSIjN0ZFM0M0Ii8+PHRleHQgeD0iMTIiIHk9IjIwIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5NTzwvdGV4dD48L3N2Zz4K';

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "MatrixOne Cloud: the instance host. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "6001 by default"},
      {"name": "account", "label": "Account", "helperText": "The tenant. Empty means sys (the Docker image’s only account)"},
      {"name": "username", "label": "User", "required": true, "helperText": "root in Docker. A full login such as acc1:admin or acc1:admin:role works too"},
      {"name": "role", "label": "Role", "helperText": "Optional: sign in with this role instead of the user’s default"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password (111 for root in the Docker image)"},
    ];

    // The same rule as loginOf in main.js: account:user:role, account:user
    // or the user alone; a user that already names its account is kept.
    const loginOf = (conn) => {
      const text = (value) => (value == null ? '' : String(value).trim());
      const user = text(conn.username);
      if (!user || /[:#]/.test(user)) return user;
      const account = text(conn.account);
      const role = text(conn.role);
      if (role) return `${account || 'sys'}:${user}:${role}`;
      return account ? `${account}:${user}` : user;
    };

    // One line for the Check account answer.
    const describeInfo = (info) => {
      const parts = [`MatrixOne ${info.release || info.version}`];
      if (info.build) parts[0] += ` (build ${info.build})`;
      parts.push(`account ${info.account}`, `user ${info.user}`, `role ${info.role}`);
      const count = (list, word) =>
        list == null ? `${word}s: no privilege to list` : `${list.length} ${word}${list.length === 1 ? '' : 's'}${list.length ? `: ${list.slice(0, 5).join(', ')}` : ''}`;
      parts.push(count(info.snapshots, 'snapshot'), count(info.stages, 'stage'));
      return parts.join(' · ');
    };

    const emptyConnection = (name) => ({
      ...{
            "type": "matrixone",
            "host": "localhost",
            "port": 6001,
            "account": "",
            "username": "root",
            "role": "",
            "password": "",
            "database": "",
            "ssl": false,
            "trustServerCertificate": false
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    // The user name stored is the full login (account:user:role), as dbt
    // and the Rosetta CLI sign in with it. MatrixOne has no schemas inside
    // a database: dbname and schema are both the database.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(loginOf(conn), secure.setDatabaseUsername, secure.deleteDatabaseUsername);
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
      type: 'matrixone',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 6001,
      account: String(form.account || '').trim(),
      username: String(form.username || '').trim(),
      role: String(form.role || '').trim(),
      database: String(form.database || '').trim(),
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
    });

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const MatrixOneForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "matrixone" ? saved : {}),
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
              : { severity: 'error', text: "MatrixOne did not answer." },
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
          const answer = await ipc.invoke("matrixone:list-databases", toSave());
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

      // Asks the main half who the login is and what the account holds.
      const checkAccount = async () => {
        if (!ipc) return;
        setChecking(true);
        setStatus(null);
        setInfo(null);
        try {
          const answer = await ipc.invoke("matrixone:server-info", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not check the account: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setInfo(describeInfo(answer.info));
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not check the account: ${(error && error.message) || error}` });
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
      const pickerHelp = "MatrixOne has no schemas inside a database: dbt builds models here";
      const login = loginOf(form);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "MatrixOne Connection",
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
          login &&
            h(Mui.Typography, { key: 'login', variant: 'caption', color: 'text.secondary' }, `Signs in as ${login}`),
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
            label: "Use TLS (needed on MatrixOne Cloud)",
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
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt uses the dbt-mysql adapter (Settings > dbt Core) plus the two MatrixOne macros in the extension's dbt-macros folder; see its README.",
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          info && h(Mui.Alert, { key: 'info', severity: 'success' }, info),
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
                key: 'check-account',
                type: 'button',
                variant: 'outlined',
                onClick: checkAccount,
                disabled: !ipc || checking || !required,
              },
              checking ? 'Checking...' : 'Check account',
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
            accentColor: "#1F4FD8",
            Form: MatrixOneForm,
            listDetails: (conn) =>
              `${conn.account ? `${conn.account} @ ` : ''}${conn.host}:${conn.port || 6001}/${conn.database || ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, loginOf, describeInfo },
    };
  },
);
