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
    kind text not null check (kind in ('text', 'voice')),
    is_locked boolean not null default false,
    allowed_roles jsonb not null default '[]'::jsonb,
    max_users integer not null default 0,
    bitrate integer not null default 64,
    is_stage boolean not null default false,
    is_temp_generator boolean not null default false,
    is_temporary boolean not null default false,
    owner_id text not null default '',
    chat_enabled boolean not null default true,
    overrides jsonb not null default '{}'::jsonb
);
alter table office_channels add column if not exists is_locked boolean not null default false;
alter table office_channels add column if not exists allowed_roles jsonb not null default '[]'::jsonb;
alter table office_channels add column if not exists max_users integer not null default 0;
alter table office_channels add column if not exists bitrate integer not null default 64;
alter table office_channels add column if not exists is_stage boolean not null default false;
alter table office_channels add column if not exists is_temp_generator boolean not null default false;
alter table office_channels add column if not exists is_temporary boolean not null default false;
alter table office_channels add column if not exists owner_id text not null default '';
alter table office_channels add column if not exists chat_enabled boolean not null default true;
alter table office_channels add column if not exists overrides jsonb not null default '{}'::jsonb;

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
alter table office_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table office_messages add column if not exists mid text not null default '';
alter table office_messages add column if not exists author_user text not null default '';
alter table office_messages add column if not exists user_mentions jsonb not null default '{}'::jsonb;
create index if not exists office_messages_mid on office_messages (channel, mid);
alter table office_messages add column if not exists reactions jsonb not null default '{}'::jsonb;
alter table office_messages add column if not exists reply_to jsonb not null default '{}'::jsonb;
alter table office_messages add column if not exists edited_at text not null default '';

-- Sohbet ekleri: gizli bucket. Politika yok; yalnız sunucu (service role) okur/yazar.
do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'storage')
       and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
        insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        values (
            'chat-attachments', 'chat-attachments', false, 10485760,
            array[
                'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'application/zip',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'text/plain', 'text/csv', 'text/markdown'
            ]
        )
        on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types;
    end if;
end
$$;

-- Topluluklar (sunucular): roller, üyeler ve kanallar. Yetki denetimi uygulama katmanındadır.
create table if not exists communities (
    id text primary key,
    name text not null,
    icon text not null default '',
    invite_code text unique,
    owner text not null default '',
    agents_enabled boolean not null default false,
    created_at timestamptz,
    extra jsonb not null default '{}'::jsonb
);
-- Keşfet: herkese açık vitrin alanları.
alter table communities add column if not exists is_public boolean not null default false;
alter table communities add column if not exists category text not null default 'Other';
alter table communities add column if not exists banner_url text not null default '';
alter table communities add column if not exists description text not null default '';
alter table communities add column if not exists boost_count integer not null default 0;
alter table communities add column if not exists boost_level integer not null default 0;
create index if not exists communities_public on communities (is_public) where is_public;
create table if not exists community_roles (
    community_id text not null references communities (id) on delete cascade,
    id text not null,
    name text not null,
    color text not null default '',
    rank integer not null check (rank between 1 and 99),
    permissions jsonb not null default '[]'::jsonb,
    primary key (community_id, id)
);
create table if not exists community_members (
    community_id text not null references communities (id) on delete cascade,
    username text not null,
    role_id text not null default 'member',
    joined_at timestamptz,
    primary key (community_id, username)
);
create index if not exists community_members_username on community_members (lower(username));
create table if not exists community_channels (
    community_id text not null references communities (id) on delete cascade,
    name text not null,
    label text not null,
    kind text not null check (kind in ('text', 'voice')),
    position integer not null default 0,
    primary key (community_id, name)
);

-- LangGraph konuşma durumu (langgraph-checkpoint-postgres ile aynı yapı).
create table if not exists checkpoint_migrations (v integer primary key);
create table if not exists checkpoints (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    parent_checkpoint_id text,
    type text,
    checkpoint jsonb not null,
    metadata jsonb not null default '{}'::jsonb,
    primary key (thread_id, checkpoint_ns, checkpoint_id)
);
create table if not exists checkpoint_blobs (
    thread_id text not null,
    checkpoint_ns text not null default '',
    channel text not null,
    version text not null,
    type text not null,
    blob bytea,
    primary key (thread_id, checkpoint_ns, channel, version)
);
create table if not exists checkpoint_writes (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    task_id text not null,
    idx integer not null,
    channel text not null,
    type text,
    blob bytea not null,
    task_path text not null default '',
    primary key (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);
create index if not exists checkpoints_thread_id_idx on checkpoints (thread_id);
create index if not exists checkpoint_blobs_thread_id_idx on checkpoint_blobs (thread_id);
create index if not exists checkpoint_writes_thread_id_idx on checkpoint_writes (thread_id);
insert into checkpoint_migrations (v) select generate_series(0, 9) on conflict (v) do nothing;

-- Varsayılan kanallar yalnız tablo boşken (ilk kurulum) eklenir; silinen kanal sonraki açılışta geri gelmez.
insert into office_channels (name, label, kind)
select name, label, kind from (values
    ('genel', 'genel', 'text'),
    ('projeler', 'projeler', 'text'),
    ('room', 'Genel', 'voice')
) as seed (name, label, kind)
where not exists (select 1 from office_channels)
on conflict (name) do nothing;

-- Topluluk dışı arkadaşlıklar. Çift (user_a < user_b) sırasıyla tek satır; requester isteği gönderen.
create table if not exists friendships (
    user_a text not null,
    user_b text not null,
    requester text not null,
    status text not null default 'pending' check (status in ('pending', 'accepted')),
    created_at timestamptz not null default now(),
    accepted_at timestamptz,
    primary key (user_a, user_b),
    check (user_a < user_b)
);
create index if not exists friendships_user_b on friendships (user_b);

-- Engellemeler: blocker -> blocked (küçük harfli kullanıcı adları).
create table if not exists user_blocks (
    blocker text not null,
    blocked text not null,
    created_at timestamptz not null default now(),
    primary key (blocker, blocked)
);

-- Birebir özel mesajlar. pair = "user_a|user_b" (sıralı kullanıcı adları).
create table if not exists direct_messages (
    id bigserial primary key,
    pair text not null,
    sender text not null,
    recipient text not null,
    text text not null,
    mid text not null unique,
    at timestamptz not null default now()
);
create index if not exists direct_messages_pair on direct_messages (pair, id);
alter table direct_messages add column if not exists reactions jsonb not null default '{}'::jsonb;
alter table direct_messages add column if not exists edited_at text not null default '';
alter table direct_messages add column if not exists reply_to text not null default '';

-- Performans: sık kullanılan sorgular için indeksler.
-- documents: alanlar ve dizinler "key like 'ws/<id>/...%'" ile önekle aranır.
create index if not exists documents_key_prefix on documents (key text_pattern_ops);
create index if not exists projects_updated on projects (updated_at, slug);
create index if not exists chat_sessions_stored on chat_sessions (stored_at, id);
create index if not exists community_channels_position on community_channels (community_id, position);
create index if not exists office_messages_author_user on office_messages (author_user);
create index if not exists direct_messages_sender on direct_messages (sender, id desc);
create index if not exists direct_messages_recipient on direct_messages (recipient, id desc);
create index if not exists friendships_user_a_status on friendships (user_a, status);
create index if not exists friendships_user_b_status on friendships (user_b, status);

-- Sosyal akış: gönderiler, beğeniler, yorumlar, takipler, kişisel notlar.
create table if not exists social_posts (
    id text primary key,
    author text not null,
    text text not null default '',
    topic text not null default '',
    media_url text not null default '',
    media_kind text not null default '',
    link_url text not null default '',
    invite_code text not null default '',
    community_id text not null default '',
    likes integer not null default 0,
    comments integer not null default 0,
    views integer not null default 0,
    created_at timestamptz not null default now(),
    seed integer not null default 0
);
create index if not exists social_posts_created on social_posts (created_at desc);
create index if not exists social_posts_topic on social_posts (topic, created_at desc);
create table if not exists social_post_likes (
    post_id text not null references social_posts (id) on delete cascade,
    username text not null,
    created_at timestamptz not null default now(),
    primary key (post_id, username)
);
create table if not exists social_post_comments (
    id text primary key,
    post_id text not null references social_posts (id) on delete cascade,
    author text not null,
    text text not null,
    created_at timestamptz not null default now()
);
create index if not exists social_post_comments_post on social_post_comments (post_id, created_at);
create table if not exists user_follows (
    follower text not null,
    following text not null,
    created_at timestamptz not null default now(),
    primary key (follower, following)
);
create index if not exists user_follows_following on user_follows (following);
create table if not exists social_notes (
    username text primary key,
    text text not null default '',
    updated_at timestamptz not null default now()
);

-- Üniversite kataloğu: üniversite / bölüm / hoca / materyal
create table if not exists universities (
    id text primary key,
    name text not null,
    slug text not null unique,
    city text not null default '',
    logo_url text not null default '',
    domain text not null default ''
);
create table if not exists university_departments (
    id text primary key,
    university_id text not null references universities (id) on delete cascade,
    faculty_name text not null default '',
    department_name text not null default '',
    source_url text not null default ''
);
create index if not exists uni_dept_uni on university_departments (university_id);
create table if not exists university_professors (
    id text primary key,
    department_id text not null references university_departments (id) on delete cascade,
    title text not null default '',
    full_name text not null default '',
    photo_url text not null default '',
    email text not null default '',
    phone text not null default '',
    profile_url text not null default ''
);
alter table university_professors add column if not exists phone text not null default '';
create index if not exists uni_prof_dept on university_professors (department_id);
create table if not exists university_courses (
    id text primary key,
    professor_id text not null references university_professors (id) on delete cascade,
    course_name text not null default '',
    years text not null default '',
    source_url text not null default ''
);
create index if not exists uni_course_prof on university_courses (professor_id, course_name);
create table if not exists academic_materials (
    id text primary key,
    professor_id text not null references university_professors (id) on delete cascade,
    course_name text not null default '',
    material_type text not null default 'not',
    exam_term text not null default 'Genel',
    academic_year text not null default '',
    title text not null default '',
    file_url text not null default '',
    uploader_id text not null default '',
    upvotes integer not null default 0,
    downloads integer not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists uni_mat_prof on academic_materials (professor_id, created_at desc);
create table if not exists academic_material_votes (
    material_id text not null references academic_materials (id) on delete cascade,
    username text not null,
    created_at timestamptz not null default now(),
    primary key (material_id, username)
);

-- Eğitim verisi (opsiyonel, TRAINING_DATA=1): ajan üretimleri. Mevcut tablolara dokunmaz.
create table if not exists training_samples (
    id text primary key,
    created_at timestamptz not null default now(),
    kind text not null default 'agent_generation',
    agent text,
    provider text,
    model text,
    workspace text,
    sample jsonb not null,
    position integer not null default 0,
    extra jsonb not null default '{}'::jsonb
);
create index if not exists training_samples_created on training_samples (created_at);

-- Supabase: tablolar PostgREST üzerinden okunamaz. RLS açık, politika yok, anon/authenticated yetkisi yok.
do $$
declare
    t text;
begin
    foreach t in array array[
        'app_settings', 'app_users', 'expenses', 'crm_opportunities', 'agent_settings',
        'memory_notes', 'knowledge_documents', 'chat_sessions', 'chat_messages',
        'projects', 'documents', 'office_channels', 'office_messages',
        'checkpoint_migrations', 'checkpoints', 'checkpoint_blobs', 'checkpoint_writes',
        'communities', 'community_roles', 'community_members', 'community_channels',
        'friendships', 'direct_messages',
        'social_posts', 'social_post_likes', 'social_post_comments', 'user_follows', 'social_notes',
        'universities', 'university_departments', 'university_professors',
        'university_courses', 'academic_materials', 'academic_material_votes',
        'training_samples'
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
