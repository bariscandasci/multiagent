-- BCD komuta merkezi şeması. Supabase ve düz PostgreSQL üzerinde tekrar çalıştırılabilir.
-- Uygulama doğrudan Postgres bağlantısıyla yazar. Supabase REST (anon/authenticated) erişimi kapalıdır.

create table if not exists app_settings (
    key text primary key,
    value jsonb not null,
    updated_at timestamptz not null default now()
);

create table if not exists app_users (
    username text primary key,
    name text,
    title text,
    password_hash text,
    role text,
    disabled boolean,
    created_at timestamptz,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);
create unique index if not exists app_users_username_fold on app_users (lower(username));

create table if not exists expenses (
    bucket text not null check (bucket in ('fixed_monthly', 'project_costs', 'income')),
    id text not null,
    name text,
    category text,
    amount numeric(14, 2),
    project text,
    source text,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb,
    primary key (bucket, id)
);

create table if not exists crm_opportunities (
    id text primary key,
    musteri_adi text,
    proje_basligi text,
    teklif_tutari numeric(14, 2),
    para_birimi text,
    durum text,
    olusturma_tarihi timestamptz,
    notlar text,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);

create table if not exists agent_settings (
    id text primary key,
    directive text,
    temperature double precision,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);

create table if not exists memory_notes (
    id text primary key,
    text text,
    created_at timestamptz,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);

create table if not exists knowledge_documents (
    id text primary key,
    title text,
    filename text,
    department text,
    summary text,
    chunks jsonb,
    created_at timestamptz,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);

create table if not exists chat_sessions (
    id text primary key,
    title text,
    created_at timestamptz,
    updated_at timestamptz,
    pending_plan jsonb,
    extra jsonb not null default '{}'::jsonb,
    stored_at timestamptz not null default now()
);

create table if not exists chat_messages (
    session_id text not null references chat_sessions (id) on delete cascade,
    position integer not null,
    role text,
    text text,
    created_at timestamptz,
    extra jsonb not null default '{}'::jsonb,
    primary key (session_id, position)
);

create table if not exists projects (
    slug text primary key,
    owner text,
    repo text,
    url text,
    description text,
    fetched_at timestamptz,
    record jsonb not null,
    updated_at timestamptz not null default now()
);

create table if not exists documents (
    key text primary key,
    body jsonb not null,
    updated_at timestamptz not null default now()
);

create table if not exists office_channels (
    name text primary key,
    label text not null,
    kind text not null check (kind in ('text', 'voice'))
);

create table if not exists office_messages (
    id bigint generated always as identity primary key,
    channel text not null,
    author text not null default '',
    name text not null default '',
    text text not null,
    mentions jsonb not null default '[]'::jsonb,
    agent boolean not null default false,
    at text not null default ''
);
create index if not exists office_messages_channel_id on office_messages (channel, id desc);

insert into office_channels (name, label, kind) values
    ('genel', 'genel', 'text'),
    ('projeler', 'projeler', 'text'),
    ('room', 'Genel', 'voice')
on conflict (name) do nothing;

-- Supabase: tablolar PostgREST üzerinden okunamaz. RLS açık, politika yok, anon/authenticated yetkisi yok.
do $$
declare
    t text;
begin
    foreach t in array array[
        'app_settings', 'app_users', 'expenses', 'crm_opportunities', 'agent_settings',
        'memory_notes', 'knowledge_documents', 'chat_sessions', 'chat_messages',
        'projects', 'documents', 'office_channels', 'office_messages'
    ] loop
        execute format('alter table %I enable row level security', t);
        if exists (select 1 from pg_roles where rolname = 'anon') then
            execute format('revoke all on table %I from anon', t);
        end if;
        if exists (select 1 from pg_roles where rolname = 'authenticated') then
            execute format('revoke all on table %I from authenticated', t);
        end if;
    end loop;
end
$$;
