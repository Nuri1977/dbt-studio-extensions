{#
  Written by the PolarDB-X extension of Rosetta DBT Studio for dbt-mysql on
  PolarDB-X. Two fixes:
  1. PolarDB-X cannot RENAME TABLE a view ("Unknown table"), and dbt-mysql
     builds a view as <model>__dbt_tmp and renames it. The view
     materialization below writes the view in place with CREATE OR REPLACE
     VIEW instead.
  2. CREATE TABLE ... AS SELECT with COUNT() and GROUP BY fails on some
     PolarDB-X builds ("Failed to execute the DDL task. Caused by: Index n
     out of bounds"). The model's query is put in a derived table, which
     PolarDB-X accepts.
  3. PolarDB-X has no temporary tables ("Do not support temporary table"),
     and dbt-mysql's incremental runs load new rows into one. The
     incremental materialization below uses an ordinary table
     <model>__dbt_tmp instead and drops it at the end of the run.
  Delete this file to go back to dbt-mysql's own macros.
#}
{% macro mysql__create_table_as(temporary, relation, sql) -%}
  {%- set sql_header = config.get('sql_header', none) -%}
  {{ sql_header if sql_header is not none }}
  create {% if temporary: -%}temporary{%- endif %} table
    {{ relation.include(database=False) }}
    {% set contract_config = config.get('contract') %}
    {% if contract_config.enforced %}
      {{ get_assert_columns_equivalent(sql) }}
      {{ get_table_columns_and_constraints() }}
      {%- set sql = get_select_subquery(sql) %}
      ( {{ sql }} )
    {% else %}
      as
      select * from (
        {{ sql }}
      ) as dbt_polardbx_model
    {% endif %}
{%- endmacro %}

{% materialization view, adapter='mysql' %}
  {%- set target_relation = this.incorporate(type='view') -%}
  {%- set existing_relation = load_cached_relation(this) -%}
  {{ run_hooks(pre_hooks, inside_transaction=False) }}
  {{ run_hooks(pre_hooks, inside_transaction=True) }}
  {% if existing_relation is not none and existing_relation.type != 'view' %}
    {{ adapter.drop_relation(existing_relation) }}
  {% endif %}
  {% call statement('main') -%}
    create or replace view {{ target_relation }} as
    {{ sql }}
  {%- endcall %}
  {% do persist_docs(target_relation, model) %}
  {{ run_hooks(post_hooks, inside_transaction=True) }}
  {{ adapter.commit() }}
  {{ run_hooks(post_hooks, inside_transaction=False) }}
  {{ return({'relations': [target_relation]}) }}
{% endmaterialization %}

{% materialization incremental, adapter='mysql' %}
  {% set unique_key = config.get('unique_key') %}
  {% set target_relation = this.incorporate(type='table') %}
  {% set existing_relation = load_relation(this) %}
  {{ run_hooks(pre_hooks, inside_transaction=False) }}
  {{ run_hooks(pre_hooks, inside_transaction=True) }}
  {% set to_drop = [] %}
  {% if existing_relation is none %}
    {% set build_sql = create_table_as(False, target_relation, sql) %}
  {% elif existing_relation.is_view or should_full_refresh() %}
    {% set backup_identifier = existing_relation.identifier ~ "__dbt_backup" %}
    {% set backup_relation = existing_relation.incorporate(path={"identifier": backup_identifier}) %}
    {% do adapter.drop_relation(backup_relation) %}
    {% do adapter.rename_relation(target_relation, backup_relation) %}
    {% set build_sql = create_table_as(False, target_relation, sql) %}
    {% do to_drop.append(backup_relation) %}
  {% else %}
    {% set tmp_relation = make_temp_relation(target_relation).incorporate(type='table') %}
    {% do adapter.drop_relation(tmp_relation) %}
    {% do run_query(create_table_as(False, tmp_relation, sql)) %}
    {% do to_drop.append(tmp_relation) %}
    {% do adapter.expand_target_column_types(from_relation=tmp_relation, to_relation=target_relation) %}
    {% set build_sql = incremental_delete(tmp_relation, target_relation, unique_key=unique_key, statement_name="pre_main") %}
    {% call statement("pre_main") %}
      {{ build_sql }}
    {% endcall %}
    {% set build_sql = incremental_insert(tmp_relation, target_relation, unique_key=unique_key) %}
  {% endif %}
  {% call statement("main") %}
    {{ build_sql }}
  {% endcall %}
  {% do persist_docs(target_relation, model) %}
  {{ run_hooks(post_hooks, inside_transaction=True) }}
  {% do adapter.commit() %}
  {% for rel in to_drop %}
    {% do adapter.drop_relation(rel) %}
  {% endfor %}
  {{ run_hooks(post_hooks, inside_transaction=False) }}
  {{ return({'relations': [target_relation]}) }}
{%- endmaterialization %}
