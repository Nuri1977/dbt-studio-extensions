// UI half of the Microsoft Fabric extension: the tile, form and icon of a
// Fabric Data Warehouse connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.fabric',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'fabric',
      displayName: 'Microsoft Fabric',
      aliases: ['fabric-warehouse'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
      lineageDialect: 'tsql',
    };

    // Microsoft Fabric's own product icon (fabric_48_color.svg from
    // Microsoft's @fabric-msft/svg-icons 13.0.0), as Studio shows its
    // built-in databases with their own logos.
    const icon = `data:image/svg+xml;utf8,${encodeURIComponent(
      "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"48\" height=\"48\" viewBox=\"0 0 48 48\" fill=\"none\"><path fill=\"url(#i7fa1c1-a)\" fill-rule=\"evenodd\" d=\"m5.64 31.6-.586 2.144c-.218.685-.524 1.693-.689 2.59a5.63 5.63 0 0 0 4.638 7.588c.792.114 1.688.108 2.692-.04l4.613-.636a2.92 2.92 0 0 0 2.421-2.127l3.175-11.662L5.64 31.599Z\" clip-rule=\"evenodd\"/><path fill=\"url(#i7fa1c1-b)\" d=\"M10.14 32.152c-4.863.753-5.861 4.423-5.861 4.423l4.656-17.11 24.333-3.292-3.318 12.052a1.71 1.71 0 0 1-1.388 1.244l-.136.022-18.423 2.684z\"/><path fill=\"url(#i7fa1c1-c)\" fill-opacity=\".8\" d=\"M10.14 32.152c-4.863.753-5.861 4.423-5.861 4.423l4.656-17.11 24.333-3.292-3.318 12.052a1.71 1.71 0 0 1-1.388 1.244l-.136.022-18.423 2.684z\"/><path fill=\"url(#i7fa1c1-d)\" d=\"m12.899 21.235 26.938-3.98a1.6 1.6 0 0 0 1.323-1.17l2.78-10.06a1.595 1.595 0 0 0-1.74-2.012L16.498 7.81a7.19 7.19 0 0 0-5.777 5.193L7.013 26.438c.744-2.717 1.202-4.355 5.886-5.203\"/><path fill=\"url(#i7fa1c1-e)\" d=\"m12.899 21.235 26.938-3.98a1.6 1.6 0 0 0 1.323-1.17l2.78-10.06a1.595 1.595 0 0 0-1.74-2.012L16.498 7.81a7.19 7.19 0 0 0-5.777 5.193L7.013 26.438c.744-2.717 1.202-4.355 5.886-5.203\"/><path fill=\"url(#i7fa1c1-f)\" fill-opacity=\".4\" d=\"m12.899 21.235 26.938-3.98a1.6 1.6 0 0 0 1.323-1.17l2.78-10.06a1.595 1.595 0 0 0-1.74-2.012L16.498 7.81a7.19 7.19 0 0 0-5.777 5.193L7.013 26.438c.744-2.717 1.202-4.355 5.886-5.203\"/><path fill=\"url(#i7fa1c1-g)\" d=\"M12.899 21.236c-3.901.706-4.87 1.962-5.514 3.932L4.279 36.577s.992-3.633 5.796-4.41l18.352-2.673.136-.022a1.71 1.71 0 0 0 1.388-1.244l2.73-9.915z\"/><path fill=\"url(#i7fa1c1-h)\" fill-opacity=\".2\" d=\"M12.899 21.236c-3.901.706-4.87 1.962-5.514 3.932L4.279 36.577s.992-3.633 5.796-4.41l18.352-2.673.136-.022a1.71 1.71 0 0 0 1.388-1.244l2.73-9.915z\"/><path fill=\"url(#i7fa1c1-i)\" fill-rule=\"evenodd\" d=\"M10.075 32.167c-4.06.657-5.392 3.345-5.71 4.164a5.63 5.63 0 0 0 4.638 7.59c.792.114 1.688.108 2.692-.039l4.613-.637a2.92 2.92 0 0 0 2.421-2.127l2.894-10.633-11.547 1.683z\" clip-rule=\"evenodd\"/><defs><linearGradient id=\"i7fa1c1-a\" x1=\"12.953\" x2=\"12.953\" y1=\"44.001\" y2=\"29.457\" gradientUnits=\"userSpaceOnUse\"><stop offset=\".056\" stop-color=\"#2AAC94\"/><stop offset=\".155\" stop-color=\"#239C87\"/><stop offset=\".372\" stop-color=\"#177E71\"/><stop offset=\".588\" stop-color=\"#0E6961\"/><stop offset=\".799\" stop-color=\"#095D57\"/><stop offset=\"1\" stop-color=\"#085954\"/></linearGradient><linearGradient id=\"i7fa1c1-b\" x1=\"31.331\" x2=\"17.286\" y1=\"33.448\" y2=\"18.173\" gradientUnits=\"userSpaceOnUse\"><stop offset=\".042\" stop-color=\"#ABE88E\"/><stop offset=\".549\" stop-color=\"#2AAA92\"/><stop offset=\".906\" stop-color=\"#117865\"/></linearGradient><linearGradient id=\"i7fa1c1-c\" x1=\"-3.182\" x2=\"10.183\" y1=\"32.706\" y2=\"28.148\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6AD6F9\"/><stop offset=\"1\" stop-color=\"#6AD6F9\" stop-opacity=\"0\"/></linearGradient><linearGradient id=\"i7fa1c1-d\" x1=\"7.013\" x2=\"42.589\" y1=\"15.219\" y2=\"15.219\" gradientUnits=\"userSpaceOnUse\"><stop offset=\".043\" stop-color=\"#25FFD4\"/><stop offset=\".874\" stop-color=\"#55DDB9\"/></linearGradient><linearGradient id=\"i7fa1c1-e\" x1=\"7.013\" x2=\"39.06\" y1=\"10.247\" y2=\"25.128\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#6AD6F9\"/><stop offset=\".23\" stop-color=\"#60E9D0\"/><stop offset=\".651\" stop-color=\"#6DE9BB\"/><stop offset=\".994\" stop-color=\"#ABE88E\"/></linearGradient><linearGradient id=\"i7fa1c1-f\" x1=\"9.978\" x2=\"27.404\" y1=\"13.031\" y2=\"16.885\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#fff\" stop-opacity=\"0\"/><stop offset=\".459\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#fff\" stop-opacity=\"0\"/></linearGradient><linearGradient id=\"i7fa1c1-g\" x1=\"15.756\" x2=\"16.168\" y1=\"27.96\" y2=\"15.74\" gradientUnits=\"userSpaceOnUse\"><stop offset=\".205\" stop-color=\"#063D3B\" stop-opacity=\"0\"/><stop offset=\".586\" stop-color=\"#063D3B\" stop-opacity=\".237\"/><stop offset=\".872\" stop-color=\"#063D3B\" stop-opacity=\".75\"/></linearGradient><linearGradient id=\"i7fa1c1-h\" x1=\"2.81\" x2=\"17.701\" y1=\"26.744\" y2=\"29.545\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#fff\" stop-opacity=\"0\"/><stop offset=\".459\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#fff\" stop-opacity=\"0\"/></linearGradient><linearGradient id=\"i7fa1c1-i\" x1=\"13.567\" x2=\"10.662\" y1=\"39.97\" y2=\"25.764\" gradientUnits=\"userSpaceOnUse\"><stop offset=\".064\" stop-color=\"#063D3B\" stop-opacity=\"0\"/><stop offset=\".17\" stop-color=\"#063D3B\" stop-opacity=\".135\"/><stop offset=\".562\" stop-color=\"#063D3B\" stop-opacity=\".599\"/><stop offset=\".85\" stop-color=\"#063D3B\" stop-opacity=\".9\"/><stop offset=\"1\" stop-color=\"#063D3B\"/></linearGradient></defs></svg>",
    )}`;

    // Writes the user name and password to Studio's keystore under the
    // connection's name (an empty one is removed), and the warehouse and
    // schema as connection fields, so dbt and the Rosetta CLI find them.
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
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    const AUTH_OPTIONS = [
      { value: 'entra-interactive', label: 'Microsoft Entra ID: sign in in the browser (MFA)' },
      { value: 'entra-service-principal', label: 'Microsoft Entra ID: service principal' },
      { value: 'entra-cli', label: 'Azure CLI (az login)' },
      { value: 'entra-default', label: 'Default credential (environment, managed identity, Azure CLI)' },
      { value: 'entra-password', label: 'Microsoft Entra ID: user and password (no MFA)' },
    ];

    const TENANT = { name: 'tenantId', label: 'Tenant ID', helperText: 'Optional: your organization\'s tenant' };

    // The sign-in fields of each method, in order. A service principal's
    // client id and secret are kept as username and password, so they go
    // to Studio's keystore like other secrets.
    const AUTH_FIELDS = {
      'entra-interactive': [
        {
          name: 'username',
          label: 'Account',
          helperText: 'Optional: you@yourcompany.com picks the account in the browser',
        },
        TENANT,
      ],
      'entra-service-principal': [
        { name: 'tenantId', label: 'Tenant ID', required: true },
        { name: 'username', label: 'Client ID', required: true, helperText: 'The app (client) ID of the app registration' },
        { name: 'password', label: 'Client secret', type: 'password', required: true },
      ],
      'entra-cli': [TENANT],
      'entra-default': [
        {
          name: 'clientId',
          label: 'Managed identity client ID',
          helperText: 'Optional: only for a user-assigned managed identity',
        },
        TENANT,
      ],
      'entra-password': [
        { name: 'username', label: 'User', required: true, helperText: 'you@yourcompany.com, an account without MFA' },
        { name: 'password', label: 'Password', type: 'password' },
        TENANT,
      ],
    };

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'SQL connection string',
        required: true,
        helperText: 'From the warehouse\'s Settings > SQL endpoint: xxxx.datawarehouse.fabric.microsoft.com',
      },
      { name: 'database', label: 'Warehouse', required: true, helperText: 'The warehouse name (the database)' },
      { name: 'schema', label: 'Schema', helperText: 'Default schema; dbt builds models here (dbo if empty)' },
    ];

    const ADVANCED_FIELDS = [
      { name: 'port', label: 'Port', helperText: '1433 by default' },
      {
        name: 'clientId',
        label: 'Client ID of your own app (browser and password sign-in)',
        helperText: 'Optional: leave empty to sign in with the Azure CLI\'s public client',
        only: ['entra-interactive', 'entra-password'],
      },
      {
        name: 'odbcDriver',
        label: 'ODBC driver (for dbt-fabric before 1.10)',
        helperText: 'Leave empty: dbt-fabric 1.10 and later bring their own driver.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'fabric',
      name: name || '',
      host: '',
      port: 1433,
      database: '',
      schema: 'dbo',
      workspace: '',
      authType: 'entra-interactive',
      username: '',
      password: '',
      tenantId: '',
      clientId: '',
      odbcDriver: '',
    });

    // Set by activate: how the form asks the main half for warehouses.
    let ipc = null;

    const pickLabel = (item) =>
      `${item.workspace} / ${item.name}${item.kind === 'lakehouse' ? ' (Lakehouse SQL endpoint, read-only)' : ''}`;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FabricForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'fabric' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [found, setFound] = React.useState(null);
      const [listing, setListing] = React.useState(false);

      // Studio's keystore, where dbt reads the login (db-user-<name>,
      // db-password-<name>). Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const [isStoring, setIsStoring] = React.useState(false);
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
              : { severity: 'error', text: 'The warehouse did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => change(field, event.target.value);

      const authType = AUTH_FIELDS[form.authType] ? form.authType : 'entra-interactive';
      const authFields = AUTH_FIELDS[authType];
      const keeps = (field) => authFields.some((spec) => spec.name === field);

      const toSave = () => ({
        ...form,
        type: 'fabric',
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || 1433,
        database: String(form.database || '').trim(),
        schema: String(form.schema || '').trim() || 'dbo',
        workspace: String(form.workspace || '').trim(),
        // Only what the chosen sign-in uses is kept.
        username: keeps('username') ? String(form.username || '').trim() : '',
        password: keeps('password') ? form.password || '' : '',
        tenantId: keeps('tenantId') ? String(form.tenantId || '').trim() : '',
        clientId:
          keeps('clientId') || ['entra-interactive', 'entra-password'].includes(authType)
            ? String(form.clientId || '').trim()
            : '',
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta command,
        // as Studio's own forms do on save.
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

      // Signs in and lists the warehouses the account can see, in the
      // workspace named in the form or in all of them.
      const listWarehouses = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('fabric:list-warehouses', toSave(), String(form.workspace || '').trim());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list warehouses: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setFound(answer.items);
            if (!answer.items.length) {
              setStatus({ severity: 'warning', text: 'No warehouse found for this account.' });
            }
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list warehouses: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const pick = (event) => {
        const item = (found || []).find((candidate) => candidate.id === event.target.value);
        if (!item) return;
        setStatus(null);
        setForm((previous) => ({ ...previous, host: item.host, database: item.name, workspace: item.workspace }));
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

      const required = [...SERVER_FIELDS, ...authFields].every(
        (spec) => !spec.required || String(form[spec.name] || '').trim(),
      );
      const picked = (found || []).find((item) => item.host === form.host && item.name === form.database);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Microsoft Fabric Connection',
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
            sx: { maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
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
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(Mui.Divider, { key: 'find-divider' }, 'Warehouse'),
          h(
            Mui.Box,
            { key: 'find', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              label: 'Workspace',
              value: form.workspace || '',
              onChange: set('workspace'),
              size: 'small',
              sx: { flex: 1 },
              helperText: 'Optional: leave empty to look in every workspace',
            }),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listWarehouses,
                disabled: !ipc || listing,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Signing in...' : 'Find warehouses',
            ),
          ),
          found &&
            found.length > 0 &&
            h(
              Mui.TextField,
              {
                key: 'pick',
                select: true,
                label: 'Pick a warehouse',
                value: picked ? picked.id : '',
                onChange: pick,
                size: 'small',
                helperText: 'Fills in the SQL connection string and the warehouse',
              },
              ...found.map((item) => h(Mui.MenuItem, { key: item.id, value: item.id }, pickLabel(item))),
            ),
          ...SERVER_FIELDS.map(renderField),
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
            ? ADVANCED_FIELDS.filter((spec) => !spec.only || spec.only.includes(authType)).map(renderField)
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own. dbt also needs the dbt-fabric adapter (Settings > dbt Core). ' +
              'dbt builds models in a Warehouse; a Lakehouse SQL analytics endpoint is read-only.',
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
      // For the tests.
      internals: { storeLogin, AUTH_FIELDS },
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#117865',
            Form: FabricForm,
            listDetails: (conn) =>
              `${conn.workspace ? `${conn.workspace} / ` : ''}${conn.database || ''}${
                conn.schema ? ` (${conn.schema})` : ''
              } on ${String(conn.host || '').split('.')[0] || 'Fabric'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' ? conn.database || '' : conn[field] == null ? '' : String(conn[field]),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
    };
  },
);
