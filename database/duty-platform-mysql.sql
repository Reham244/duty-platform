/* =====================================================================
   School Duty Platform - DATABASE VERSION 2 (standalone Duty module)
   MySQL 8.0.19 or newer. Re-runnable: drops and recreates database
   duty_platform_v2 and loads DUMMY data. The running prototype uses
   duty_platform (version 1), which this script does not touch.

   What changed from version 1 (decisions of the meeting of 6 December 2026)
   1. Users became EMPLOYEES: any employee can be given a duty, not only teachers.
   2. The matron role and session initiation are gone (sessions start in the LMS).
   3. Stages of a teacher come from the linked COURSES (employee_courses ->
      courses -> stages). Staff without courses are linked by hand
      (employee_stage_links). View v_employee_stages joins both.
   4. Hierarchy: every role has a hierarchy_level. A person may assign duties only
      to people whose highest level is LOWER than their own.
   5. Permission-based access control: roles have permissions (role_permissions).
      Admins create roles and choose their permissions. Core permissions:
        assign_duty_all    : assign duties to any employee
        assign_duty_stage  : see and assign only for employees of the user's stage(s)
   6. Data from the main LMS: employees, stages and courses arrive with an
      external_id. A new employee gets the DUTY role mapped from the LMS role
      (lms_role_mappings) ONCE. After that, role changes made in this system stay
      local and are never overwritten by a sync (employee_roles.source = 'local').
   7. assignments have valid_from / valid_to, so a duty can end on a date without
      losing history. duty_exceptions cancels duties on a day (holiday).
   8. Reporting table stats_daily (filled nightly) and sync_runs (LMS syncs).

   The rule "may A assign a duty to B for stage S?" (enforced by the backend):
     (A has assign_duty_all  OR  A has assign_duty_stage AND S is one of A's stages
        AND B is linked to S)
     AND  authority_level(A) > authority_level(B)   AND B is active.
   ===================================================================== */
SET SQL_SAFE_UPDATES = 0;
DROP DATABASE IF EXISTS duty_platform_v2;
CREATE DATABASE duty_platform_v2 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE duty_platform_v2;

-- =====================================================================
-- 1. Organisation (data that comes from the main LMS)
-- =====================================================================
CREATE TABLE stages (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  external_id VARCHAR(40) NULL UNIQUE,        -- id of the stage in the main LMS
  name        VARCHAR(50) NOT NULL UNIQUE,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE courses (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  external_id VARCHAR(40) NULL UNIQUE,        -- id of the course in the main LMS
  code        VARCHAR(30) NOT NULL UNIQUE,
  name        VARCHAR(100) NOT NULL,
  subject     VARCHAR(60) NULL,
  stage_id    INT NOT NULL,                   -- the stage the course belongs to
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT fk_course_stage FOREIGN KEY (stage_id) REFERENCES stages(id),
  INDEX idx_course_stage (stage_id)
);

CREATE TABLE employees (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  external_id    VARCHAR(40) NULL UNIQUE,     -- id in the main LMS: the key of the sync
  employee_code  VARCHAR(30) NOT NULL UNIQUE,
  full_name      VARCHAR(100) NOT NULL,
  email          VARCHAR(150) NOT NULL UNIQUE,
  job_title      VARCHAR(80) NULL,
  department     VARCHAR(80) NULL,
  subject        VARCHAR(60) NULL,            -- shown next to the name (teachers)
  weekly_target  DECIMAL(4,1) NULL,           -- normal duties per week; empty = the school default
  lms_role_key   VARCHAR(40) NULL,            -- role reported by the LMS at the last sync (information only)
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at DATETIME NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_emp_name (full_name)
);

CREATE TABLE employee_courses (
  employee_id INT NOT NULL,
  course_id   INT NOT NULL,
  source      VARCHAR(10) NOT NULL DEFAULT 'lms',   -- lms or manual
  PRIMARY KEY (employee_id, course_id),
  CONSTRAINT chk_ec_source CHECK (source IN ('lms','manual')),
  CONSTRAINT fk_ec_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_ec_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
  INDEX idx_ec_course (course_id)
);

CREATE TABLE employee_stage_links (
  employee_id INT NOT NULL,
  stage_id    INT NOT NULL,
  created_by  INT NULL,                       -- the admin who linked them
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_id, stage_id),
  CONSTRAINT fk_esl_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_esl_stage FOREIGN KEY (stage_id) REFERENCES stages(id) ON DELETE CASCADE,
  CONSTRAINT fk_esl_creator FOREIGN KEY (created_by) REFERENCES employees(id) ON DELETE SET NULL
);

CREATE TABLE sync_runs (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  source            VARCHAR(20) NOT NULL DEFAULT 'lms',
  started_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at       DATETIME NULL,
  status            VARCHAR(10) NOT NULL DEFAULT 'running',   -- running, success or failed
  employees_created INT NOT NULL DEFAULT 0,
  employees_updated INT NOT NULL DEFAULT 0,
  courses_synced    INT NOT NULL DEFAULT 0,
  message           VARCHAR(500) NULL,
  CONSTRAINT chk_sync_status CHECK (status IN ('running','success','failed'))
);

-- =====================================================================
-- 2. Roles and permissions (permission-based access control)
-- =====================================================================
CREATE TABLE roles (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  code            VARCHAR(40) NOT NULL UNIQUE,
  name            VARCHAR(60) NOT NULL,
  description     VARCHAR(250) NULL,
  hierarchy_level INT NOT NULL DEFAULT 10,    -- higher = more authority. Decides who may assign duties to whom
  is_system       BOOLEAN NOT NULL DEFAULT FALSE,   -- built-in roles cannot be deleted
  created_by      INT NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_role_level CHECK (hierarchy_level BETWEEN 0 AND 1000),
  CONSTRAINT fk_role_creator FOREIGN KEY (created_by) REFERENCES employees(id) ON DELETE SET NULL
);

CREATE TABLE permissions (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(50) NOT NULL UNIQUE,    -- for example assign_duty_all
  name        VARCHAR(100) NOT NULL,
  description VARCHAR(250) NULL,
  module      VARCHAR(30) NOT NULL,           -- duties, attendance, substitutions, statistics, administration, logs
  scope       VARCHAR(10) NOT NULL DEFAULT 'all',   -- self, stage, all or system
  CONSTRAINT chk_perm_scope CHECK (scope IN ('self','stage','all','system'))
);

CREATE TABLE role_permissions (
  role_id       INT NOT NULL,
  permission_id INT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  CONSTRAINT fk_rp_permission FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
  INDEX idx_rp_permission (permission_id)
);

CREATE TABLE employee_roles (
  employee_id INT NOT NULL,
  role_id     INT NOT NULL,
  source      VARCHAR(10) NOT NULL DEFAULT 'local',   -- lms: inherited at the first sync. local: set in this system, never overwritten
  assigned_by INT NULL,
  assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_id, role_id),
  CONSTRAINT chk_er_source CHECK (source IN ('lms','local')),
  CONSTRAINT fk_er_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_er_role FOREIGN KEY (role_id) REFERENCES roles(id),
  CONSTRAINT fk_er_assigner FOREIGN KEY (assigned_by) REFERENCES employees(id) ON DELETE SET NULL,
  INDEX idx_er_role (role_id)
);

CREATE TABLE lms_role_mappings (
  lms_role_key VARCHAR(40) PRIMARY KEY,       -- a role name or key in the main LMS
  role_id      INT NOT NULL,                  -- the duty role a new employee with that LMS role receives
  CONSTRAINT fk_lrm_role FOREIGN KEY (role_id) REFERENCES roles(id)
);

-- =====================================================================
-- 3. Duties
-- =====================================================================
CREATE TABLE areas (
  id   INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE duty_types (
  id     INT AUTO_INCREMENT PRIMARY KEY,
  code   VARCHAR(40) NOT NULL UNIQUE,         -- snack, break, dismissal, after-school-program ...
  name   VARCHAR(50) NOT NULL,
  colour VARCHAR(7)  NOT NULL DEFAULT '#6b7a90',
  weight DECIMAL(4,1) NOT NULL DEFAULT 1      -- for workload later
);

CREATE TABLE duty_slots (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  stage_id     INT NOT NULL,                  -- the stage of a duty comes from its slot
  duty_type_id INT NOT NULL,
  area_id      INT NOT NULL,
  day_of_week  TINYINT NOT NULL,              -- 0 = Sunday ... 6 = Saturday
  start_time   TIME NOT NULL,
  end_time     TIME NOT NULL,
  CONSTRAINT chk_slot_day CHECK (day_of_week BETWEEN 0 AND 6),
  CONSTRAINT chk_slot_time CHECK (end_time > start_time),
  CONSTRAINT fk_slot_stage FOREIGN KEY (stage_id) REFERENCES stages(id),
  CONSTRAINT fk_slot_type FOREIGN KEY (duty_type_id) REFERENCES duty_types(id),
  CONSTRAINT fk_slot_area FOREIGN KEY (area_id) REFERENCES areas(id)
);

CREATE TABLE assignments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  slot_id     INT NOT NULL,
  employee_id INT NOT NULL,                   -- any employee, not only teachers
  assigned_by INT NULL,                       -- who assigned it (must pass the hierarchy and stage rules)
  valid_from  DATE NOT NULL DEFAULT (CURRENT_DATE),
  valid_to    DATE NULL,                      -- last day of the duty; empty = continues
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_assignment UNIQUE (slot_id, employee_id, valid_from),
  CONSTRAINT chk_assign_dates CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT fk_assign_slot FOREIGN KEY (slot_id) REFERENCES duty_slots(id) ON DELETE CASCADE,
  CONSTRAINT fk_assign_employee FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT fk_assign_assigner FOREIGN KEY (assigned_by) REFERENCES employees(id) ON DELETE SET NULL,
  INDEX idx_assign_employee (employee_id)
);

CREATE TABLE duty_exceptions (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  day_date   DATE NOT NULL,
  stage_id   INT NULL,                        -- empty = all stages
  reason     VARCHAR(200) NOT NULL,           -- holiday, exam day, event ...
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_exception UNIQUE (day_date, stage_id),
  CONSTRAINT fk_exc_stage FOREIGN KEY (stage_id) REFERENCES stages(id) ON DELETE CASCADE,
  CONSTRAINT fk_exc_creator FOREIGN KEY (created_by) REFERENCES employees(id) ON DELETE SET NULL
);

-- =====================================================================
-- 4. Attendance, substitutions and requests
-- =====================================================================
CREATE TABLE attendance_records (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id INT NOT NULL,
  duty_date     DATE NOT NULL,
  status        VARCHAR(12) NOT NULL DEFAULT 'unmarked',
  marked_by     INT NULL,
  marked_at     DATETIME NULL,
  note          VARCHAR(250) NULL,
  CONSTRAINT uq_attendance UNIQUE (assignment_id, duty_date),
  CONSTRAINT chk_att_status CHECK (status IN ('unmarked','present','late','absent','substituted')),
  CONSTRAINT fk_att_assign FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_att_marker FOREIGN KEY (marked_by) REFERENCES employees(id) ON DELETE SET NULL
);

CREATE TABLE substitutions (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id         INT NOT NULL,
  duty_date             DATE NOT NULL,
  substitute_employee_id INT NOT NULL,
  added_by              INT NOT NULL,
  reason                VARCHAR(250) NULL,
  status                VARCHAR(10) NOT NULL DEFAULT 'unmarked',   -- the substitute's own attendance
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_substitution UNIQUE (assignment_id, duty_date),
  CONSTRAINT chk_sub_status CHECK (status IN ('unmarked','present','late','absent')),
  CONSTRAINT fk_sub_assign FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_employee FOREIGN KEY (substitute_employee_id) REFERENCES employees(id),
  CONSTRAINT fk_sub_added FOREIGN KEY (added_by) REFERENCES employees(id)
);

CREATE TABLE substitution_requests (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id INT NOT NULL,                 -- the duty
  duty_date     DATE NOT NULL,                -- the day it is needed
  requested_by  INT NOT NULL,                 -- the employee, or the supervisor who asked for them
  reason        VARCHAR(250) NULL,
  status        VARCHAR(10) NOT NULL DEFAULT 'open',   -- open, covered or cancelled
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_request UNIQUE (assignment_id, duty_date),
  CONSTRAINT chk_req_status CHECK (status IN ('open','covered','cancelled')),
  CONSTRAINT fk_req_assign FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_req_by FOREIGN KEY (requested_by) REFERENCES employees(id)
);

-- =====================================================================
-- 5. Settings, notifications and logs
-- =====================================================================
CREATE TABLE settings (
  name          VARCHAR(60) PRIMARY KEY,
  setting_value VARCHAR(200) NOT NULL
);

CREATE TABLE notifications (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  employee_id INT NOT NULL,                   -- who receives it
  kind        VARCHAR(30) NOT NULL,           -- duty-reminder, substitution, excused, substitution-request
  title       VARCHAR(120) NOT NULL,
  body        VARCHAR(500) NOT NULL,
  created_by  INT NULL,                       -- who sent it
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at     DATETIME NULL,
  CONSTRAINT fk_notif_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_by FOREIGN KEY (created_by) REFERENCES employees(id) ON DELETE SET NULL,
  INDEX idx_notif_employee (employee_id, read_at)
);

CREATE TABLE reminder_log (
  assignment_id INT NOT NULL,
  duty_date     DATE NOT NULL,
  sent_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (assignment_id, duty_date),     -- one automatic reminder per duty per day
  CONSTRAINT fk_rem_assign FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
);

CREATE TABLE audit_log (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor_id   INT NULL,                        -- empty = the system (automatic jobs)
  action     VARCHAR(40) NOT NULL,            -- attendance.mark, substitution.add, role.change, ...
  summary    VARCHAR(500) NOT NULL,           -- a readable sentence: who did what
  details    TEXT NULL,                       -- the raw details as JSON
  outcome    VARCHAR(10) NOT NULL DEFAULT 'ok',   -- ok, denied or error
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES employees(id) ON DELETE SET NULL,
  INDEX idx_audit_time (created_at),
  INDEX idx_audit_actor (actor_id),
  INDEX idx_audit_action (action)
);

CREATE TABLE system_log (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  level       VARCHAR(8)   NOT NULL,          -- info, warn, error
  source      VARCHAR(20)  NOT NULL,          -- http, db, scheduler, app, sync
  method      VARCHAR(8)   NULL,
  path        VARCHAR(300) NULL,
  status      SMALLINT     NULL,
  duration_ms INT          NULL,
  employee_id INT          NULL,              -- no foreign key: a log line never blocks a change
  message     VARCHAR(500) NOT NULL,
  details     TEXT         NULL,              -- error codes and stack traces as JSON
  INDEX idx_sys_time (created_at),
  INDEX idx_sys_level (level),
  INDEX idx_sys_source (source),
  INDEX idx_sys_status (status)
);

-- The reporting table: one flat row per duty per day, filled by the nightly sync.
-- The statistics dashboard reads only this table. It has no foreign keys on purpose.
CREATE TABLE stats_daily (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id      INT NOT NULL,
  duty_date          DATE NOT NULL,
  day_of_week        TINYINT NOT NULL,
  stage              VARCHAR(50) NOT NULL,
  duty_type          VARCHAR(40) NOT NULL,    -- the duty type code, for example break
  place              VARCHAR(80) NOT NULL,
  start_time         TIME NOT NULL,
  end_time           TIME NOT NULL,
  hours              DECIMAL(4,2) NOT NULL,
  employee_id        INT NOT NULL,
  employee_name      VARCHAR(100) NOT NULL,
  employee_subject   VARCHAR(60) NULL,
  status             VARCHAR(12) NOT NULL DEFAULT 'unmarked',   -- present, late, absent, unmarked
  marked_by          VARCHAR(100) NULL,
  marked_at          DATETIME NULL,
  substitute_id      INT NULL,
  substitute_name    VARCHAR(100) NULL,
  substitute_subject VARCHAR(60) NULL,
  substitute_status  VARCHAR(12) NULL,        -- the substitute's own mark
  substitution_by    VARCHAR(100) NULL,
  synced_at          DATETIME NOT NULL,
  UNIQUE KEY uq_stats_duty_day (assignment_id, duty_date),
  INDEX idx_stats_date (duty_date),
  INDEX idx_stats_employee (employee_id, duty_date),
  INDEX idx_stats_stage (stage, duty_date)
);

-- =====================================================================
-- 6. Views (derived data, nothing is stored twice)
-- =====================================================================
-- The stages of an employee: from the courses they are linked to, plus manual links.
CREATE VIEW v_employee_stages AS
SELECT x.employee_id AS employee_id,
       x.stage_id    AS stage_id,
       GROUP_CONCAT(DISTINCT x.origin ORDER BY x.origin SEPARATOR ',') AS sources
FROM (
  SELECT ec.employee_id AS employee_id, c.stage_id AS stage_id, 'course' AS origin
  FROM employee_courses ec
  JOIN courses c ON c.id = ec.course_id AND c.is_active = TRUE
  UNION ALL
  SELECT l.employee_id, l.stage_id, 'manual' FROM employee_stage_links l
) x
GROUP BY x.employee_id, x.stage_id;

-- The authority of an employee: the highest hierarchy level of their roles.
CREATE VIEW v_employee_authority AS
SELECT er.employee_id AS employee_id, MAX(r.hierarchy_level) AS authority_level
FROM employee_roles er
JOIN roles r ON r.id = er.role_id
GROUP BY er.employee_id;

-- All permissions of an employee: the union over their roles.
CREATE VIEW v_employee_permissions AS
SELECT DISTINCT er.employee_id AS employee_id, p.code AS permission_code
FROM employee_roles er
JOIN role_permissions rp ON rp.role_id = er.role_id
JOIN permissions p ON p.id = rp.permission_id;

-- =====================================================================
-- 7. Reference data
-- =====================================================================
INSERT INTO stages(external_id,name) VALUES ('LMS-S-1','Foundation'),('LMS-S-2','Elementary'),('LMS-S-3','Middle & High');
INSERT INTO duty_types(code,name,colour,weight) VALUES
 ('snack','Snack','#2f6fb5',1),('break','Break','#c9820a',1),('dismissal','Dismissal','#7a4fb0',1);
INSERT INTO settings(name,setting_value) VALUES ('normal_duties_per_week','5');
INSERT INTO areas(name) VALUES ('Soccer Field'), ('Basketball Field'), ('Rainbow Lane'), ('Cafeteria'), ('Garage'), ('Basketball'), ('Gate 7');

-- Courses (dummy, from the LMS): one course per subject in each stage
INSERT INTO courses(external_id,code,name,subject,stage_id) VALUES
 ('LMS-C-001','FND-MATH','Math (Foundation)','Math',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-002','FND-ELA','ELA (Foundation)','ELA',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-003','FND-SCI','Science (Foundation)','Science',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-004','FND-ARB','Arabic (Foundation)','Arabic',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-005','FND-STEM','STEM (Foundation)','STEM',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-006','FND-SOC','Social Studies (Foundation)','Social Studies',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-007','FND-ART','Art (Foundation)','Art',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-008','FND-CHR','Character Building (Foundation)','Character Building',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-009','FND-CS','CS (Foundation)','CS',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-010','FND-ESS','ESS (Foundation)','ESS',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-011','FND-DRM','Drama (Foundation)','Drama',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-012','FND-PE','PE (Foundation)','PE',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-013','ELM-MATH','Math (Elementary)','Math',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-014','ELM-ELA','ELA (Elementary)','ELA',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-015','ELM-SCI','Science (Elementary)','Science',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-016','ELM-ARB','Arabic (Elementary)','Arabic',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-017','ELM-STEM','STEM (Elementary)','STEM',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-018','ELM-SOC','Social Studies (Elementary)','Social Studies',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-019','ELM-ART','Art (Elementary)','Art',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-020','ELM-CHR','Character Building (Elementary)','Character Building',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-021','ELM-CS','CS (Elementary)','CS',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-022','ELM-ESS','ESS (Elementary)','ESS',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-023','ELM-DRM','Drama (Elementary)','Drama',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-024','ELM-PE','PE (Elementary)','PE',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-025','MHS-MATH','Math (Middle & High)','Math',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-026','MHS-ELA','ELA (Middle & High)','ELA',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-027','MHS-SCI','Science (Middle & High)','Science',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-028','MHS-ARB','Arabic (Middle & High)','Arabic',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-029','MHS-STEM','STEM (Middle & High)','STEM',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-030','MHS-SOC','Social Studies (Middle & High)','Social Studies',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-031','MHS-ART','Art (Middle & High)','Art',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-032','MHS-CHR','Character Building (Middle & High)','Character Building',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-033','MHS-CS','CS (Middle & High)','CS',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-034','MHS-ESS','ESS (Middle & High)','ESS',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-035','MHS-DRM','Drama (Middle & High)','Drama',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-036','MHS-PE','PE (Middle & High)','PE',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-037','FND-FRE','French (Foundation)','French',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-038','ELM-FRE','French (Elementary)','French',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-039','MHS-FRE','French (Middle & High)','French',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-040','FND-MUS','Music (Foundation)','Music',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-041','ELM-MUS','Music (Elementary)','Music',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-042','MHS-MUS','Music (Middle & High)','Music',(SELECT id FROM stages WHERE name='Middle & High')),
 ('LMS-C-043','FND-GER','German (Foundation)','German',(SELECT id FROM stages WHERE name='Foundation')),
 ('LMS-C-044','ELM-GER','German (Elementary)','German',(SELECT id FROM stages WHERE name='Elementary')),
 ('LMS-C-045','MHS-GER','German (Middle & High)','German',(SELECT id FROM stages WHERE name='Middle & High'));

-- Roles. hierarchy_level decides who may assign duties to whom (higher assigns to lower).
INSERT INTO roles(code,name,description,hierarchy_level,is_system) VALUES
 ('employee','Employee','Any staff member. Sees own duties and can request a substitution.',10,TRUE),
 ('teacher','Teacher','Teaching staff with duties.',10,TRUE),
 ('supervisor','Supervisor','Discipline department. Works across all stages.',40,TRUE),
 ('hr','HR','Human resources. Statistics for all stages.',50,TRUE),
 ('head_of_stage','Head of stage','Leads one or more stages. Sees and assigns only within them. Ranks above the supervisor.',60,TRUE),
 ('admin','Admin','Everything. Includes the deputy principal.',100,TRUE);

-- The permission catalogue
INSERT INTO permissions(code,name,module,scope) VALUES
 ('view_own_duties','See own duties and attendance','duties','self'),
 ('request_substitution','Request a substitution for own duties','substitutions','self'),
 ('view_duties_all','See the duties of every employee','duties','all'),
 ('view_duties_stage','See the duties of the employees of own stage(s)','duties','stage'),
 ('assign_duty_all','Assign duties to any employee (lower in the hierarchy)','duties','all'),
 ('assign_duty_stage','Assign duties only to employees of own stage(s) (lower in the hierarchy)','duties','stage'),
 ('mark_attendance_all','Mark attendance for any duty','attendance','all'),
 ('mark_attendance_stage','Mark attendance for duties in own stage(s)','attendance','stage'),
 ('manage_substitutions_all','Request and assign substitutes for any duty','substitutions','all'),
 ('manage_substitutions_stage','Request and assign substitutes in own stage(s)','substitutions','stage'),
 ('send_notifications_all','Notify the employees on duty, any stage','notifications','all'),
 ('send_notifications_stage','Notify the employees on duty in own stage(s)','notifications','stage'),
 ('view_statistics_all','See statistics of every stage','statistics','all'),
 ('view_statistics_stage','See statistics of own stage(s)','statistics','stage'),
 ('manage_duty_types','Add and change duty types','administration','system'),
 ('manage_roles','Create roles, choose their permissions and assign roles','administration','system'),
 ('manage_settings','Change settings such as the normal number of duties','administration','system'),
 ('view_audit_log','See the audit log','logs','system'),
 ('view_system_log','See the system log','logs','system'),
 ('run_data_sync','Update the statistics table and start a sync with the LMS','administration','system');

-- Which permission each built-in role has (the admin gets all of them)
CREATE TEMPORARY TABLE rp_plan (role_code VARCHAR(40), perm_code VARCHAR(50));
INSERT INTO rp_plan VALUES
 ('employee','view_own_duties'),
 ('employee','request_substitution'),
 ('teacher','view_own_duties'),
 ('teacher','request_substitution'),
 ('supervisor','view_own_duties'),
 ('supervisor','request_substitution'),
 ('supervisor','view_duties_all'),
 ('supervisor','assign_duty_all'),
 ('supervisor','mark_attendance_all'),
 ('supervisor','manage_substitutions_all'),
 ('supervisor','send_notifications_all'),
 ('hr','view_own_duties'),
 ('hr','request_substitution'),
 ('hr','view_statistics_all'),
 ('head_of_stage','view_own_duties'),
 ('head_of_stage','request_substitution'),
 ('head_of_stage','view_duties_stage'),
 ('head_of_stage','assign_duty_stage'),
 ('head_of_stage','mark_attendance_stage'),
 ('head_of_stage','manage_substitutions_stage'),
 ('head_of_stage','send_notifications_stage'),
 ('head_of_stage','view_statistics_stage');
INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id, p.id FROM rp_plan x JOIN roles r ON r.code = x.role_code JOIN permissions p ON p.code = x.perm_code;
DROP TEMPORARY TABLE rp_plan;
INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin';

-- A custom role, as an admin would create it: coordinates duty attendance for all stages
INSERT INTO roles(code,name,description,hierarchy_level,is_system)
VALUES ('duty_coordinator','Duty coordinator','Example of a custom role: sees all duties and marks attendance in every stage.',30,FALSE);
INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
  ON p.code IN ('view_own_duties','request_substitution','view_duties_all','mark_attendance_all')
WHERE r.code = 'duty_coordinator';

-- How the roles of the main LMS map to the duty roles (used once, when an employee is created)
INSERT INTO lms_role_mappings(lms_role_key,role_id) VALUES
 ('LMS_STAFF',(SELECT id FROM roles WHERE code='employee')),
 ('LMS_TEACHER',(SELECT id FROM roles WHERE code='teacher')),
 ('LMS_SUPERVISOR',(SELECT id FROM roles WHERE code='supervisor')),
 ('LMS_HR',(SELECT id FROM roles WHERE code='hr')),
 ('LMS_HEAD_OF_STAGE',(SELECT id FROM roles WHERE code='head_of_stage')),
 ('LMS_ADMIN',(SELECT id FROM roles WHERE code='admin'));

-- =====================================================================
-- 8. People (dummy). Teacher N has id N+5. Non-teaching staff can have duties too.
-- =====================================================================
INSERT INTO employees(external_id,employee_code,full_name,email,job_title,department,subject,weekly_target,lms_role_key,last_synced_at) VALUES
 ('LMS-E-001','E0001','Admin 01','admin01@example.com','Deputy Principal','Administration',NULL,NULL,'LMS_ADMIN',NOW()),
 ('LMS-E-002','E0002','Supervisor 01','supervisor01@example.com','Supervisor','Discipline',NULL,NULL,'LMS_SUPERVISOR',NOW()),
 ('LMS-E-003','E0003','Head of Foundation','head.foundation@example.com','Head of Stage','Foundation',NULL,NULL,'LMS_HEAD_OF_STAGE',NOW()),
 ('LMS-E-004','E0004','Head of Elementary','head.elementary@example.com','Head of Stage','Elementary',NULL,NULL,'LMS_HEAD_OF_STAGE',NOW()),
 ('LMS-E-005','E0005','Head of Middle & High','head.middlehigh@example.com','Head of Stage','Middle & High',NULL,NULL,'LMS_HEAD_OF_STAGE',NOW()),
 ('LMS-E-006','E0006','Teacher 01','teacher01@example.com','Teacher','Foundation','Math',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-007','E0007','Teacher 02','teacher02@example.com','Teacher','Foundation','ELA',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-008','E0008','Teacher 03','teacher03@example.com','Teacher','Foundation','Science',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-009','E0009','Teacher 04','teacher04@example.com','Teacher','Foundation','Arabic',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-010','E0010','Teacher 05','teacher05@example.com','Teacher','Foundation','STEM',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-011','E0011','Teacher 06','teacher06@example.com','Teacher','Foundation','Social Studies',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-012','E0012','Teacher 07','teacher07@example.com','Teacher','Foundation','Art',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-013','E0013','Teacher 08','teacher08@example.com','Teacher','Foundation','Character Building',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-014','E0014','Teacher 09','teacher09@example.com','Teacher','Foundation','CS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-015','E0015','Teacher 10','teacher10@example.com','Teacher','Foundation','ESS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-016','E0016','Teacher 11','teacher11@example.com','Teacher','Foundation','Drama',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-017','E0017','Teacher 12','teacher12@example.com','Teacher','Foundation','PE',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-018','E0018','Teacher 13','teacher13@example.com','Teacher','Elementary','Math',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-019','E0019','Teacher 14','teacher14@example.com','Teacher','Elementary','ELA',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-020','E0020','Teacher 15','teacher15@example.com','Teacher','Elementary','Science',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-021','E0021','Teacher 16','teacher16@example.com','Teacher','Elementary','Arabic',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-022','E0022','Teacher 17','teacher17@example.com','Teacher','Elementary','STEM',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-023','E0023','Teacher 18','teacher18@example.com','Teacher','Elementary','Social Studies',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-024','E0024','Teacher 19','teacher19@example.com','Teacher','Elementary','Art',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-025','E0025','Teacher 20','teacher20@example.com','Teacher','Elementary','Character Building',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-026','E0026','Teacher 21','teacher21@example.com','Teacher','Elementary','CS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-027','E0027','Teacher 22','teacher22@example.com','Teacher','Elementary','ESS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-028','E0028','Teacher 23','teacher23@example.com','Teacher','Elementary','Drama',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-029','E0029','Teacher 24','teacher24@example.com','Teacher','Elementary','PE',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-030','E0030','Teacher 25','teacher25@example.com','Teacher','Middle & High','Math',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-031','E0031','Teacher 26','teacher26@example.com','Teacher','Middle & High','ELA',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-032','E0032','Teacher 27','teacher27@example.com','Teacher','Middle & High','Science',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-033','E0033','Teacher 28','teacher28@example.com','Teacher','Middle & High','Arabic',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-034','E0034','Teacher 29','teacher29@example.com','Teacher','Middle & High','STEM',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-035','E0035','Teacher 30','teacher30@example.com','Teacher','Middle & High','Social Studies',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-036','E0036','Teacher 31','teacher31@example.com','Teacher','Middle & High','Art',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-037','E0037','Teacher 32','teacher32@example.com','Teacher','Middle & High','Character Building',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-038','E0038','Teacher 33','teacher33@example.com','Teacher','Middle & High','CS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-039','E0039','Teacher 34','teacher34@example.com','Teacher','Middle & High','ESS',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-040','E0040','Teacher 35','teacher35@example.com','Teacher','Middle & High','Drama',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-041','E0041','Teacher 36','teacher36@example.com','Teacher','Middle & High','PE',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-042','E0042','Teacher 37','teacher37@example.com','Teacher','Middle & High','Math',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-043','E0043','Teacher 38','teacher38@example.com','Teacher','Middle & High','ELA',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-044','E0044','Teacher 39','teacher39@example.com','Teacher','Middle & High','Science',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-045','E0045','Teacher 40','teacher40@example.com','Teacher','Middle & High','Arabic',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-046','E0046','Teacher 41','teacher41@example.com','Teacher','Middle & High','STEM',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-047','E0047','Teacher 42','teacher42@example.com','Teacher','Middle & High','Social Studies',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-048','E0048','Teacher 43','teacher43@example.com','Teacher','All stages','French',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-049','E0049','Teacher 44','teacher44@example.com','Teacher','All stages','Music',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-050','E0050','Teacher 45','teacher45@example.com','Teacher','All stages','German',NULL,'LMS_TEACHER',NOW()),
 ('LMS-E-051','E0051','HR 01','hr01@example.com','HR Officer','Human Resources',NULL,NULL,'LMS_HR',NOW()),
 ('LMS-E-052','E0052','Nurse 01','nurse01@example.com','School Nurse','Clinic',NULL,NULL,'LMS_STAFF',NOW()),
 ('LMS-E-053','E0053','Receptionist 01','reception01@example.com','Receptionist','Administration',NULL,NULL,'LMS_STAFF',NOW()),
 ('LMS-E-054','E0054','Security 01','security01@example.com','Security Officer','Security',NULL,NULL,'LMS_STAFF',NOW());

-- First sync: every employee inherits the duty role mapped from the LMS role. Only once.
INSERT INTO employee_roles(employee_id,role_id,source,assigned_by)
SELECT e.id, m.role_id, 'lms', NULL FROM employees e JOIN lms_role_mappings m ON m.lms_role_key = e.lms_role_key;

-- A local change made in the Duty system (never overwritten by a later sync):
-- the receptionist also coordinates duty attendance
INSERT INTO employee_roles(employee_id,role_id,source,assigned_by) VALUES
 ((SELECT id FROM employees WHERE full_name='Receptionist 01'),
  (SELECT id FROM roles WHERE code='duty_coordinator'),'local',
  (SELECT id FROM employees WHERE full_name='Admin 01'));

-- Courses of each teacher. A teacher's stages are DERIVED from these links (view v_employee_stages).
-- The specialists (French, Music, German) teach in all three stages.
CREATE TEMPORARY TABLE tc_plan (full_name VARCHAR(100), course_code VARCHAR(30));
INSERT INTO tc_plan VALUES
 ('Teacher 01','FND-MATH'),
 ('Teacher 02','FND-ELA'),
 ('Teacher 03','FND-SCI'),
 ('Teacher 04','FND-ARB'),
 ('Teacher 05','FND-STEM'),
 ('Teacher 06','FND-SOC'),
 ('Teacher 07','FND-ART'),
 ('Teacher 08','FND-CHR'),
 ('Teacher 09','FND-CS'),
 ('Teacher 10','FND-ESS'),
 ('Teacher 11','FND-DRM'),
 ('Teacher 12','FND-PE'),
 ('Teacher 13','ELM-MATH'),
 ('Teacher 14','ELM-ELA'),
 ('Teacher 15','ELM-SCI'),
 ('Teacher 16','ELM-ARB'),
 ('Teacher 17','ELM-STEM'),
 ('Teacher 18','ELM-SOC'),
 ('Teacher 19','ELM-ART'),
 ('Teacher 20','ELM-CHR'),
 ('Teacher 21','ELM-CS'),
 ('Teacher 22','ELM-ESS'),
 ('Teacher 23','ELM-DRM'),
 ('Teacher 24','ELM-PE'),
 ('Teacher 25','MHS-MATH'),
 ('Teacher 26','MHS-ELA'),
 ('Teacher 27','MHS-SCI'),
 ('Teacher 28','MHS-ARB'),
 ('Teacher 29','MHS-STEM'),
 ('Teacher 30','MHS-SOC'),
 ('Teacher 31','MHS-ART'),
 ('Teacher 32','MHS-CHR'),
 ('Teacher 33','MHS-CS'),
 ('Teacher 34','MHS-ESS'),
 ('Teacher 35','MHS-DRM'),
 ('Teacher 36','MHS-PE'),
 ('Teacher 37','MHS-MATH'),
 ('Teacher 38','MHS-ELA'),
 ('Teacher 39','MHS-SCI'),
 ('Teacher 40','MHS-ARB'),
 ('Teacher 41','MHS-STEM'),
 ('Teacher 42','MHS-SOC'),
 ('Teacher 43','FND-FRE'),
 ('Teacher 43','ELM-FRE'),
 ('Teacher 43','MHS-FRE'),
 ('Teacher 44','FND-MUS'),
 ('Teacher 44','ELM-MUS'),
 ('Teacher 44','MHS-MUS'),
 ('Teacher 45','FND-GER'),
 ('Teacher 45','ELM-GER'),
 ('Teacher 45','MHS-GER');
INSERT INTO employee_courses(employee_id,course_id,source)
SELECT e.id, c.id, 'lms' FROM tc_plan t JOIN employees e ON e.full_name = t.full_name JOIN courses c ON c.code = t.course_code;
DROP TEMPORARY TABLE tc_plan;

-- Staff without courses are linked to their stage(s) by hand: the heads of stage, the nurse and security.
INSERT INTO employee_stage_links(employee_id,stage_id,created_by)
SELECT e.id, s.id, (SELECT id FROM employees WHERE full_name='Admin 01')
FROM employees e CROSS JOIN stages s
WHERE (e.full_name='Head of Foundation' AND s.name='Foundation')
   OR (e.full_name='Head of Elementary' AND s.name='Elementary')
   OR (e.full_name='Head of Middle & High' AND s.name='Middle & High')
   OR (e.full_name='Security 01')
   OR (e.full_name='Nurse 01' AND s.name IN ('Foundation','Elementary'));

INSERT INTO sync_runs(source,started_at,finished_at,status,employees_created,employees_updated,courses_synced,message)
VALUES ('lms',NOW(),NOW(),'success',54,0,45,'Initial sync (dummy data)');

-- =====================================================================
-- 9. Duty plan (dummy): stage, day, type, place, times, employee
-- =====================================================================
CREATE TEMPORARY TABLE plan (
  stage VARCHAR(50), day_of_week TINYINT, type_code VARCHAR(20), area VARCHAR(80),
  start_time TIME, end_time TIME, full_name VARCHAR(100));
INSERT INTO plan VALUES
  ('Foundation',0,'snack','Soccer Field','08:45','09:00','Teacher 01'),
  ('Foundation',0,'snack','Basketball Field','08:45','09:00','Teacher 02'),
  ('Foundation',0,'snack','Cafeteria','08:45','09:00','Teacher 03'),
  ('Foundation',0,'break','Soccer Field','12:00','12:30','Teacher 04'),
  ('Foundation',0,'break','Basketball Field','12:00','12:30','Teacher 05'),
  ('Foundation',0,'break','Rainbow Lane','12:00','12:30','Teacher 06'),
  ('Foundation',0,'break','Cafeteria','12:00','12:30','Teacher 07'),
  ('Foundation',0,'break','Cafeteria','12:00','12:30','Teacher 08'),
  ('Foundation',0,'dismissal','Garage','14:00','14:15','Teacher 09'),
  ('Foundation',0,'dismissal','Garage','14:00','14:15','Teacher 10'),
  ('Foundation',0,'dismissal','Basketball','14:00','14:15','Teacher 11'),
  ('Foundation',0,'dismissal','Gate 7','14:00','14:15','Teacher 12'),
  ('Foundation',0,'dismissal','Gate 7','14:00','14:15','Teacher 43'),
  ('Foundation',1,'snack','Soccer Field','08:45','09:00','Teacher 44'),
  ('Foundation',1,'snack','Basketball Field','08:45','09:00','Teacher 45'),
  ('Foundation',1,'snack','Cafeteria','08:45','09:00','Teacher 01'),
  ('Foundation',1,'break','Soccer Field','12:00','12:30','Teacher 02'),
  ('Foundation',1,'break','Basketball Field','12:00','12:30','Teacher 03'),
  ('Foundation',1,'break','Rainbow Lane','12:00','12:30','Teacher 04'),
  ('Foundation',1,'break','Cafeteria','12:00','12:30','Teacher 05'),
  ('Foundation',1,'break','Cafeteria','12:00','12:30','Teacher 06'),
  ('Foundation',1,'dismissal','Garage','14:00','14:15','Teacher 07'),
  ('Foundation',1,'dismissal','Garage','14:00','14:15','Teacher 08'),
  ('Foundation',1,'dismissal','Basketball','14:00','14:15','Teacher 09'),
  ('Foundation',1,'dismissal','Gate 7','14:00','14:15','Teacher 10'),
  ('Foundation',1,'dismissal','Gate 7','14:00','14:15','Teacher 11'),
  ('Foundation',2,'snack','Soccer Field','08:45','09:00','Teacher 12'),
  ('Foundation',2,'snack','Basketball Field','08:45','09:00','Teacher 43'),
  ('Foundation',2,'snack','Cafeteria','08:45','09:00','Teacher 44'),
  ('Foundation',2,'break','Soccer Field','12:00','12:30','Teacher 45'),
  ('Foundation',2,'break','Basketball Field','12:00','12:30','Teacher 01'),
  ('Foundation',2,'break','Rainbow Lane','12:00','12:30','Teacher 02'),
  ('Foundation',2,'break','Cafeteria','12:00','12:30','Teacher 03'),
  ('Foundation',2,'break','Cafeteria','12:00','12:30','Teacher 04'),
  ('Foundation',2,'dismissal','Garage','14:00','14:15','Teacher 05'),
  ('Foundation',2,'dismissal','Garage','14:00','14:15','Teacher 06'),
  ('Foundation',2,'dismissal','Basketball','14:00','14:15','Teacher 07'),
  ('Foundation',2,'dismissal','Gate 7','14:00','14:15','Teacher 08'),
  ('Foundation',2,'dismissal','Gate 7','14:00','14:15','Teacher 09'),
  ('Foundation',3,'snack','Soccer Field','08:45','09:00','Teacher 10'),
  ('Foundation',3,'snack','Basketball Field','08:45','09:00','Teacher 11'),
  ('Foundation',3,'snack','Cafeteria','08:45','09:00','Teacher 12'),
  ('Foundation',3,'break','Soccer Field','12:00','12:30','Teacher 43'),
  ('Foundation',3,'break','Basketball Field','12:00','12:30','Teacher 44'),
  ('Foundation',3,'break','Rainbow Lane','12:00','12:30','Teacher 45'),
  ('Foundation',3,'break','Cafeteria','12:00','12:30','Teacher 01'),
  ('Foundation',3,'break','Cafeteria','12:00','12:30','Teacher 02'),
  ('Foundation',3,'dismissal','Garage','14:00','14:15','Teacher 03'),
  ('Foundation',3,'dismissal','Garage','14:00','14:15','Teacher 04'),
  ('Foundation',3,'dismissal','Basketball','14:00','14:15','Teacher 05'),
  ('Foundation',3,'dismissal','Gate 7','14:00','14:15','Teacher 06'),
  ('Foundation',3,'dismissal','Gate 7','14:00','14:15','Teacher 07'),
  ('Foundation',4,'snack','Soccer Field','08:45','09:00','Teacher 08'),
  ('Foundation',4,'snack','Basketball Field','08:45','09:00','Teacher 09'),
  ('Foundation',4,'snack','Cafeteria','08:45','09:00','Teacher 10'),
  ('Foundation',4,'break','Soccer Field','12:00','12:30','Teacher 11'),
  ('Foundation',4,'break','Basketball Field','12:00','12:30','Teacher 12'),
  ('Foundation',4,'break','Rainbow Lane','12:00','12:30','Teacher 43'),
  ('Foundation',4,'break','Cafeteria','12:00','12:30','Teacher 44'),
  ('Foundation',4,'break','Cafeteria','12:00','12:30','Teacher 45'),
  ('Foundation',4,'dismissal','Garage','14:00','14:15','Teacher 01'),
  ('Foundation',4,'dismissal','Garage','14:00','14:15','Teacher 02'),
  ('Foundation',4,'dismissal','Basketball','14:00','14:15','Teacher 03'),
  ('Foundation',4,'dismissal','Gate 7','14:00','14:15','Teacher 04'),
  ('Foundation',4,'dismissal','Gate 7','14:00','14:15','Teacher 05'),
  ('Elementary',0,'snack','Soccer Field','09:05','09:20','Teacher 17'),
  ('Elementary',0,'snack','Basketball Field','09:05','09:20','Teacher 18'),
  ('Elementary',0,'snack','Cafeteria','09:05','09:20','Teacher 19'),
  ('Elementary',0,'break','Soccer Field','12:35','13:05','Teacher 20'),
  ('Elementary',0,'break','Basketball Field','12:35','13:05','Teacher 21'),
  ('Elementary',0,'break','Rainbow Lane','12:35','13:05','Teacher 22'),
  ('Elementary',0,'break','Cafeteria','12:35','13:05','Teacher 23'),
  ('Elementary',0,'break','Cafeteria','12:35','13:05','Teacher 24'),
  ('Elementary',0,'dismissal','Garage','14:20','14:35','Teacher 43'),
  ('Elementary',0,'dismissal','Garage','14:20','14:35','Teacher 44'),
  ('Elementary',0,'dismissal','Basketball','14:20','14:35','Teacher 45'),
  ('Elementary',0,'dismissal','Gate 7','14:20','14:35','Teacher 13'),
  ('Elementary',0,'dismissal','Gate 7','14:20','14:35','Teacher 14'),
  ('Elementary',1,'snack','Soccer Field','09:05','09:20','Teacher 15'),
  ('Elementary',1,'snack','Basketball Field','09:05','09:20','Teacher 16'),
  ('Elementary',1,'snack','Cafeteria','09:05','09:20','Teacher 17'),
  ('Elementary',1,'break','Soccer Field','12:35','13:05','Teacher 18'),
  ('Elementary',1,'break','Basketball Field','12:35','13:05','Teacher 19'),
  ('Elementary',1,'break','Rainbow Lane','12:35','13:05','Teacher 20'),
  ('Elementary',1,'break','Cafeteria','12:35','13:05','Teacher 21'),
  ('Elementary',1,'break','Cafeteria','12:35','13:05','Teacher 22'),
  ('Elementary',1,'dismissal','Garage','14:20','14:35','Teacher 23'),
  ('Elementary',1,'dismissal','Garage','14:20','14:35','Teacher 24'),
  ('Elementary',1,'dismissal','Basketball','14:20','14:35','Teacher 43'),
  ('Elementary',1,'dismissal','Gate 7','14:20','14:35','Teacher 44'),
  ('Elementary',1,'dismissal','Gate 7','14:20','14:35','Teacher 45'),
  ('Elementary',2,'snack','Soccer Field','09:05','09:20','Teacher 13'),
  ('Elementary',2,'snack','Basketball Field','09:05','09:20','Teacher 14'),
  ('Elementary',2,'snack','Cafeteria','09:05','09:20','Teacher 15'),
  ('Elementary',2,'break','Soccer Field','12:35','13:05','Teacher 16'),
  ('Elementary',2,'break','Basketball Field','12:35','13:05','Teacher 17'),
  ('Elementary',2,'break','Rainbow Lane','12:35','13:05','Teacher 18'),
  ('Elementary',2,'break','Cafeteria','12:35','13:05','Teacher 19'),
  ('Elementary',2,'break','Cafeteria','12:35','13:05','Teacher 20'),
  ('Elementary',2,'dismissal','Garage','14:20','14:35','Teacher 21'),
  ('Elementary',2,'dismissal','Garage','14:20','14:35','Teacher 22'),
  ('Elementary',2,'dismissal','Basketball','14:20','14:35','Teacher 23'),
  ('Elementary',2,'dismissal','Gate 7','14:20','14:35','Teacher 24'),
  ('Elementary',2,'dismissal','Gate 7','14:20','14:35','Teacher 43'),
  ('Elementary',3,'snack','Soccer Field','09:05','09:20','Teacher 44'),
  ('Elementary',3,'snack','Basketball Field','09:05','09:20','Teacher 45'),
  ('Elementary',3,'snack','Cafeteria','09:05','09:20','Teacher 13'),
  ('Elementary',3,'break','Soccer Field','12:35','13:05','Teacher 14'),
  ('Elementary',3,'break','Basketball Field','12:35','13:05','Teacher 15'),
  ('Elementary',3,'break','Rainbow Lane','12:35','13:05','Teacher 16'),
  ('Elementary',3,'break','Cafeteria','12:35','13:05','Teacher 17'),
  ('Elementary',3,'break','Cafeteria','12:35','13:05','Teacher 18'),
  ('Elementary',3,'dismissal','Garage','14:20','14:35','Teacher 19'),
  ('Elementary',3,'dismissal','Garage','14:20','14:35','Teacher 20'),
  ('Elementary',3,'dismissal','Basketball','14:20','14:35','Teacher 21'),
  ('Elementary',3,'dismissal','Gate 7','14:20','14:35','Teacher 22'),
  ('Elementary',3,'dismissal','Gate 7','14:20','14:35','Teacher 23'),
  ('Elementary',4,'snack','Soccer Field','09:05','09:20','Teacher 24'),
  ('Elementary',4,'snack','Basketball Field','09:05','09:20','Teacher 43'),
  ('Elementary',4,'snack','Cafeteria','09:05','09:20','Teacher 44'),
  ('Elementary',4,'break','Soccer Field','12:35','13:05','Teacher 45'),
  ('Elementary',4,'break','Basketball Field','12:35','13:05','Teacher 13'),
  ('Elementary',4,'break','Rainbow Lane','12:35','13:05','Teacher 14'),
  ('Elementary',4,'break','Cafeteria','12:35','13:05','Teacher 15'),
  ('Elementary',4,'break','Cafeteria','12:35','13:05','Teacher 16'),
  ('Elementary',4,'dismissal','Garage','14:20','14:35','Teacher 17'),
  ('Elementary',4,'dismissal','Garage','14:20','14:35','Teacher 18'),
  ('Elementary',4,'dismissal','Basketball','14:20','14:35','Teacher 19'),
  ('Elementary',4,'dismissal','Gate 7','14:20','14:35','Teacher 20'),
  ('Elementary',4,'dismissal','Gate 7','14:20','14:35','Teacher 21'),
  ('Middle & High',0,'snack','Soccer Field','09:25','09:40','Teacher 34'),
  ('Middle & High',0,'snack','Basketball Field','09:25','09:40','Teacher 35'),
  ('Middle & High',0,'snack','Cafeteria','09:25','09:40','Teacher 36'),
  ('Middle & High',0,'break','Soccer Field','13:10','13:40','Teacher 43'),
  ('Middle & High',0,'break','Basketball Field','13:10','13:40','Teacher 44'),
  ('Middle & High',0,'break','Rainbow Lane','13:10','13:40','Teacher 45'),
  ('Middle & High',0,'break','Cafeteria','13:10','13:40','Teacher 25'),
  ('Middle & High',0,'break','Cafeteria','13:10','13:40','Teacher 26'),
  ('Middle & High',0,'dismissal','Garage','14:40','14:55','Teacher 27'),
  ('Middle & High',0,'dismissal','Garage','14:40','14:55','Teacher 28'),
  ('Middle & High',0,'dismissal','Basketball','14:40','14:55','Teacher 29'),
  ('Middle & High',0,'dismissal','Gate 7','14:40','14:55','Teacher 30'),
  ('Middle & High',0,'dismissal','Gate 7','14:40','14:55','Teacher 31'),
  ('Middle & High',1,'snack','Soccer Field','09:25','09:40','Teacher 32'),
  ('Middle & High',1,'snack','Basketball Field','09:25','09:40','Teacher 33'),
  ('Middle & High',1,'snack','Cafeteria','09:25','09:40','Teacher 34'),
  ('Middle & High',1,'break','Soccer Field','13:10','13:40','Teacher 35'),
  ('Middle & High',1,'break','Basketball Field','13:10','13:40','Teacher 36'),
  ('Middle & High',1,'break','Rainbow Lane','13:10','13:40','Teacher 43'),
  ('Middle & High',1,'break','Cafeteria','13:10','13:40','Teacher 44'),
  ('Middle & High',1,'break','Cafeteria','13:10','13:40','Teacher 45'),
  ('Middle & High',1,'dismissal','Garage','14:40','14:55','Teacher 25'),
  ('Middle & High',1,'dismissal','Garage','14:40','14:55','Teacher 26'),
  ('Middle & High',1,'dismissal','Basketball','14:40','14:55','Teacher 27'),
  ('Middle & High',1,'dismissal','Gate 7','14:40','14:55','Teacher 28'),
  ('Middle & High',1,'dismissal','Gate 7','14:40','14:55','Teacher 29'),
  ('Middle & High',2,'snack','Soccer Field','09:25','09:40','Teacher 30'),
  ('Middle & High',2,'snack','Basketball Field','09:25','09:40','Teacher 31'),
  ('Middle & High',2,'snack','Cafeteria','09:25','09:40','Teacher 32'),
  ('Middle & High',2,'break','Soccer Field','13:10','13:40','Teacher 33'),
  ('Middle & High',2,'break','Basketball Field','13:10','13:40','Teacher 34'),
  ('Middle & High',2,'break','Rainbow Lane','13:10','13:40','Teacher 35'),
  ('Middle & High',2,'break','Cafeteria','13:10','13:40','Teacher 36'),
  ('Middle & High',2,'break','Cafeteria','13:10','13:40','Teacher 43'),
  ('Middle & High',2,'dismissal','Garage','14:40','14:55','Teacher 44'),
  ('Middle & High',2,'dismissal','Garage','14:40','14:55','Teacher 45'),
  ('Middle & High',2,'dismissal','Basketball','14:40','14:55','Teacher 25'),
  ('Middle & High',2,'dismissal','Gate 7','14:40','14:55','Teacher 26'),
  ('Middle & High',2,'dismissal','Gate 7','14:40','14:55','Teacher 27'),
  ('Middle & High',3,'snack','Soccer Field','09:25','09:40','Teacher 28'),
  ('Middle & High',3,'snack','Basketball Field','09:25','09:40','Teacher 29'),
  ('Middle & High',3,'snack','Cafeteria','09:25','09:40','Teacher 30'),
  ('Middle & High',3,'break','Soccer Field','13:10','13:40','Teacher 31'),
  ('Middle & High',3,'break','Basketball Field','13:10','13:40','Teacher 32'),
  ('Middle & High',3,'break','Rainbow Lane','13:10','13:40','Teacher 33'),
  ('Middle & High',3,'break','Cafeteria','13:10','13:40','Teacher 34'),
  ('Middle & High',3,'break','Cafeteria','13:10','13:40','Teacher 35'),
  ('Middle & High',3,'dismissal','Garage','14:40','14:55','Teacher 36'),
  ('Middle & High',3,'dismissal','Garage','14:40','14:55','Teacher 43'),
  ('Middle & High',3,'dismissal','Basketball','14:40','14:55','Teacher 44'),
  ('Middle & High',3,'dismissal','Gate 7','14:40','14:55','Teacher 45'),
  ('Middle & High',3,'dismissal','Gate 7','14:40','14:55','Teacher 25'),
  ('Middle & High',4,'snack','Soccer Field','09:25','09:40','Teacher 26'),
  ('Middle & High',4,'snack','Basketball Field','09:25','09:40','Teacher 27'),
  ('Middle & High',4,'snack','Cafeteria','09:25','09:40','Teacher 28'),
  ('Middle & High',4,'break','Soccer Field','13:10','13:40','Teacher 29'),
  ('Middle & High',4,'break','Basketball Field','13:10','13:40','Teacher 30'),
  ('Middle & High',4,'break','Rainbow Lane','13:10','13:40','Teacher 31'),
  ('Middle & High',4,'break','Cafeteria','13:10','13:40','Teacher 32'),
  ('Middle & High',4,'break','Cafeteria','13:10','13:40','Teacher 33'),
  ('Middle & High',4,'dismissal','Garage','14:40','14:55','Teacher 34'),
  ('Middle & High',4,'dismissal','Garage','14:40','14:55','Teacher 35'),
  ('Middle & High',4,'dismissal','Basketball','14:40','14:55','Teacher 36'),
  ('Middle & High',4,'dismissal','Gate 7','14:40','14:55','Teacher 43'),
  ('Middle & High',4,'dismissal','Gate 7','14:40','14:55','Teacher 44'),
  ('Foundation',0,'dismissal','Garage','14:00','14:15','Security 01'),
  ('Elementary',0,'dismissal','Garage','14:20','14:35','Security 01'),
  ('Middle & High',0,'dismissal','Garage','14:40','14:55','Security 01');

INSERT INTO duty_slots(stage_id,duty_type_id,area_id,day_of_week,start_time,end_time)
SELECT DISTINCT s.id, t.id, a.id, p.day_of_week, p.start_time, p.end_time
FROM plan p
JOIN stages s ON s.name = p.stage
JOIN duty_types t ON t.code = p.type_code
JOIN areas a ON a.name = p.area;

SET @admin = (SELECT id FROM employees WHERE full_name='Admin 01');
INSERT INTO assignments(slot_id,employee_id,assigned_by,valid_from)
SELECT sl.id, e.id, @admin, DATE_SUB(CURDATE(), INTERVAL 60 DAY)
FROM plan p
JOIN stages s ON s.name = p.stage
JOIN duty_types t ON t.code = p.type_code
JOIN areas a ON a.name = p.area
JOIN duty_slots sl ON sl.stage_id=s.id AND sl.duty_type_id=t.id AND sl.area_id=a.id AND sl.day_of_week=p.day_of_week
JOIN employees e ON e.full_name = p.full_name;
DROP TEMPORARY TABLE plan;

-- =====================================================================
-- 10. Four past weeks of attendance (random, mostly present)
-- =====================================================================
SET @yesterday = DATE_SUB(CURDATE(), INTERVAL 1 DAY);
SET @supervisor = (SELECT id FROM employees WHERE full_name='Supervisor 01');
INSERT INTO attendance_records(assignment_id,duty_date,status,marked_by,marked_at)
SELECT x.assignment_id, x.duty_date,
       CASE WHEN x.r < 80 THEN 'present' WHEN x.r < 92 THEN 'late' ELSE 'absent' END,
       @supervisor, NOW()
FROM (
  SELECT a.id AS assignment_id,
         DATE_SUB(
           DATE_SUB(@yesterday, INTERVAL MOD(MOD(DAYOFWEEK(@yesterday)-1,7) - sl.day_of_week + 7, 7) DAY),
           INTERVAL 7*(w.n-1) DAY) AS duty_date,
         FLOOR(RAND()*100) AS r
  FROM assignments a
  JOIN duty_slots sl ON sl.id = a.slot_id
  CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) w
) x;

-- =====================================================================
-- 11. One example substitution (Elementary, Sunday break, cafeteria)
-- =====================================================================
SET @a = (SELECT a.id FROM assignments a
          JOIN employees e ON e.id=a.employee_id
          JOIN duty_slots sl ON sl.id=a.slot_id
          JOIN duty_types t ON t.id=sl.duty_type_id
          JOIN areas ar ON ar.id=sl.area_id
          JOIN stages s ON s.id=sl.stage_id
          WHERE e.full_name='Teacher 23' AND t.code='break' AND ar.name='Cafeteria'
            AND s.name='Elementary' AND sl.day_of_week=0
          LIMIT 1);
SET @d = (SELECT MAX(duty_date) FROM attendance_records WHERE assignment_id=@a);
UPDATE attendance_records SET status='substituted' WHERE assignment_id=@a AND duty_date=@d;
INSERT INTO substitutions(assignment_id,duty_date,substitute_employee_id,added_by,reason,status)
VALUES (@a,@d,(SELECT id FROM employees WHERE full_name='Teacher 15'),@supervisor,'Emergency reported by the teacher','present');
INSERT INTO substitution_requests(assignment_id,duty_date,requested_by,reason,status)
VALUES (@a,@d,(SELECT employee_id FROM assignments WHERE id=@a),'Family emergency','covered');

-- =====================================================================
-- 12. Quick checks
-- Expected: employees 54, stages 3, courses 45, roles 7, permissions 20,
--           role_permissions 46, employee_roles 55, duty_slots 150,
--           assignments 198, attendance_records 792, substitutions 1
-- =====================================================================
SELECT 'employees' AS table_name, COUNT(*) AS row_count FROM employees
UNION ALL SELECT 'stages', COUNT(*) FROM stages
UNION ALL SELECT 'courses', COUNT(*) FROM courses
UNION ALL SELECT 'roles', COUNT(*) FROM roles
UNION ALL SELECT 'permissions', COUNT(*) FROM permissions
UNION ALL SELECT 'role_permissions', COUNT(*) FROM role_permissions
UNION ALL SELECT 'employee_roles', COUNT(*) FROM employee_roles
UNION ALL SELECT 'duty_slots', COUNT(*) FROM duty_slots
UNION ALL SELECT 'assignments', COUNT(*) FROM assignments
UNION ALL SELECT 'attendance_records', COUNT(*) FROM attendance_records
UNION ALL SELECT 'substitutions', COUNT(*) FROM substitutions;

-- =====================================================================
-- Try these (select the query and press the lightning bolt):
-- =====================================================================
-- 1. The stages of Teacher 43 (French), derived from the courses: 3 rows
--    SELECT s.name FROM v_employee_stages es JOIN stages s ON s.id = es.stage_id
--    WHERE es.employee_id = (SELECT id FROM employees WHERE full_name='Teacher 43');
-- 2. The permissions of the Head of Elementary
--    SELECT permission_code FROM v_employee_permissions
--    WHERE employee_id = (SELECT id FROM employees WHERE full_name='Head of Elementary');
-- 3. Who may the Head of Elementary assign duties to? (same stage, lower authority)
--    SET @assigner = (SELECT id FROM employees WHERE full_name='Head of Elementary');
--    SELECT DISTINCT e.full_name
--    FROM employees e
--    JOIN v_employee_stages es ON es.employee_id = e.id
--    JOIN v_employee_authority ea ON ea.employee_id = e.id
--    WHERE e.is_active = TRUE
--      AND es.stage_id IN (SELECT stage_id FROM v_employee_stages WHERE employee_id = @assigner)
--      AND ea.authority_level < (SELECT authority_level FROM v_employee_authority WHERE employee_id = @assigner);
