import { db } from './db'

export function ensureSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      password_hash TEXT,
      nickname TEXT NOT NULL,
      is_guest INTEGER NOT NULL DEFAULT 1,
      daily_goal INTEGER NOT NULL DEFAULT 20,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      headword TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phonetic TEXT NOT NULL DEFAULT '',
      pos TEXT NOT NULL DEFAULT '',
      meaning_cn TEXT NOT NULL,
      example_en TEXT NOT NULL DEFAULT '',
      example_cn TEXT NOT NULL DEFAULT '',
      example_form TEXT NOT NULL DEFAULT '',
      example_source TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'cet6',
      is_core INTEGER NOT NULL DEFAULT 1,
      book TEXT NOT NULL DEFAULT '2026-06'
    );

    CREATE TABLE IF NOT EXISTS system_wordbooks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'cet6',
      kind TEXT NOT NULL DEFAULT 'exam',
      sort_order INTEGER NOT NULL DEFAULT 100,
      source TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS seed_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wordbook_membership (
      book_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, word_id),
      FOREIGN KEY (book_id) REFERENCES system_wordbooks(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wbm_book ON wordbook_membership (book_id, position);
    CREATE INDEX IF NOT EXISTS idx_wbm_word ON wordbook_membership (word_id);

    CREATE TABLE IF NOT EXISTS custom_wordbooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wordbook_words (
      book_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, word_id),
      FOREIGN KEY (book_id) REFERENCES custom_wordbooks(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wordbook_words_book ON wordbook_words (book_id, position);

    CREATE TABLE IF NOT EXISTS hidden_system_wordbooks (
      user_id TEXT NOT NULL,
      book_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, book_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS dictionary (
      word TEXT PRIMARY KEY COLLATE NOCASE,
      phonetic TEXT NOT NULL DEFAULT '',
      pos TEXT NOT NULL DEFAULT '',
      meaning_cn TEXT NOT NULL,
      translation TEXT NOT NULL DEFAULT '',
      tag TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS dictionary_forms (
      form TEXT PRIMARY KEY COLLATE NOCASE,
      base TEXT NOT NULL COLLATE NOCASE,
      FOREIGN KEY (base) REFERENCES dictionary(word) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_dictionary_forms_base ON dictionary_forms (base);

    CREATE TABLE IF NOT EXISTS word_reviews (
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      box INTEGER NOT NULL DEFAULT 0,
      due_at TEXT NOT NULL,
      last_result TEXT,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, word_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_word_reviews_due ON word_reviews (user_id, due_at);

    CREATE TABLE IF NOT EXISTS word_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      mode TEXT NOT NULL,
      result TEXT NOT NULL,
      errors INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_word_logs_user_time ON word_logs (user_id, created_at);

    -- 词典浏览索引：dictionary（11,237 条）与 words（词书里的词，例如 hello 只在这里）
    -- 合并成一张表，并补上「这个词属于哪一级」——level 只有三档，按词书归属算：
    -- 出现在任一本四级词书里就是 cet4，只出现在六级词书里是 cet6，两边都没有是 general。
    -- 不在请求时现算，是因为按词 JOIN membership 现算要扫十几万行，翻页会明显变慢。
    CREATE TABLE IF NOT EXISTS dictionary_index (
      word TEXT PRIMARY KEY,
      phonetic TEXT NOT NULL DEFAULT '',
      pos TEXT NOT NULL DEFAULT '',
      meaning_cn TEXT NOT NULL DEFAULT '',
      tag TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'general',
      core INTEGER NOT NULL DEFAULT 0,
      has_example INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_dict_index_level ON dictionary_index (level, word);

    CREATE TABLE IF NOT EXISTS notebook (
      user_id TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      context_en TEXT NOT NULL DEFAULT '',
      word_form TEXT NOT NULL DEFAULT '',
      source_question_id INTEGER,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, word_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS papers (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'cet6',
      year INTEGER,
      month INTEGER,
      set_no INTEGER,
      source_note TEXT NOT NULL DEFAULT '',
      duration_min INTEGER NOT NULL DEFAULT 12,
      order_no INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL,
      order_no INTEGER NOT NULL,
      title TEXT NOT NULL,
      passage_title TEXT NOT NULL,
      passage TEXT NOT NULL,
      translation TEXT NOT NULL DEFAULT '',
      paragraphs_json TEXT NOT NULL DEFAULT '[]',
      instructions TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'reading',
      audio_file TEXT NOT NULL DEFAULT '',
      duration_min INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      UNIQUE (paper_id, order_no)
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section_id TEXT NOT NULL,
      order_no INTEGER NOT NULL,
      no INTEGER NOT NULL,
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL,
      answer TEXT NOT NULL,
      explanation_json TEXT NOT NULL DEFAULT '{}',
      key_words_json TEXT NOT NULL DEFAULT '[]',
      group_label TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
      UNIQUE (section_id, no)
    );
    CREATE INDEX IF NOT EXISTS idx_questions_section ON questions (section_id, order_no);

    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      paper_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'reading',
      status TEXT NOT NULL DEFAULT 'in_progress',
      correct_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts (user_id, started_at);

    CREATE TABLE IF NOT EXISTS attempt_sections (
      attempt_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      correct_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (attempt_id, section_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS answers (
      attempt_id TEXT NOT NULL,
      question_id INTEGER NOT NULL,
      selected TEXT,
      uncertain TEXT,
      is_correct INTEGER,
      time_ms INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT,
      PRIMARY KEY (attempt_id, question_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );
    -- 统计页按「本次作答 + 批改时间」取数，没有这条索引会退化成全表扫。
    -- 必须放在 answers 建表之后：全新库执行到这一行时表还不存在，会报 no such table。
    CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers (attempt_id, checked_at);

    CREATE TABLE IF NOT EXISTS responses (
      attempt_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      word_count INTEGER NOT NULL DEFAULT 0,
      self_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (attempt_id, section_id),
      FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS annotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, target_type, target_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      route TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      body_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    /*
     * 自定义错题册：存的是筛选条件（filter_json），不是题目 id。
     * 存 id 的册子过一个月就过期了 —— 新错题进不来、已掌握的还赖在册子里；
     * 存条件，册子永远跟着错题池走。
     */
    CREATE TABLE IF NOT EXISTS mistake_collections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      filter_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_collections_user ON mistake_collections (user_id, updated_at);

    CREATE TABLE IF NOT EXISTS mistake_marks (
      user_id TEXT NOT NULL,
      question_id INTEGER NOT NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_result TEXT NOT NULL DEFAULT '',
      mastered_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, question_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `)

  // Lightweight migrations for databases created before the dictionary/paragraph work.
  const columns = (table: string) =>
    new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    )
  const ensureColumn = (table: string, column: string, definition: string) => {
    if (!columns(table).has(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
  ensureColumn('words', 'phonetic', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('words', 'example_form', "TEXT NOT NULL DEFAULT ''")
  // 错题上的一句话笔记与收藏：只加列，不动 answers。
  // 册子置顶：常用的一两本钉在最前面，不用每次往下找。
  ensureColumn('mistake_collections', 'pinned', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn('mistake_marks', 'note', 'TEXT')
  ensureColumn('mistake_marks', 'favorited_at', 'TEXT')
  ensureColumn('words', 'example_source', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('words', 'is_core', 'INTEGER NOT NULL DEFAULT 1')
  ensureColumn('words', 'book', "TEXT NOT NULL DEFAULT '2026-06'")
  ensureColumn('sections', 'paragraphs_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn('sections', 'type', "TEXT NOT NULL DEFAULT 'reading'")
  ensureColumn('sections', 'audio_file', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('sections', 'duration_min', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn('sections', 'meta_json', "TEXT NOT NULL DEFAULT '{}'")
  ensureColumn('questions', 'group_label', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('attempts', 'scope', "TEXT NOT NULL DEFAULT 'reading'")
  ensureColumn('notebook', 'word_form', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('users', 'daily_goal', 'INTEGER NOT NULL DEFAULT 20')
  ensureColumn('users', 'active_book', "TEXT NOT NULL DEFAULT 'cet6-core1500'")
  ensureColumn('users', 'exam_date', "TEXT NOT NULL DEFAULT ''")
  // 到期复习的日配额由用户自己定（默认 60）：攒了几百个到期词时，一次全推不是「复习」是「劝退」。
  // 令牌版本：改密码 / 点「退出所有设备」时 +1，旧 cookie 立刻失效
  ensureColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn('users', 'review_cap', 'INTEGER NOT NULL DEFAULT 60')
  ensureColumn('responses', 'self_json', "TEXT NOT NULL DEFAULT '{}'")
}
