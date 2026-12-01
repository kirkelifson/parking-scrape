require 'sqlite3'

# Opens the archive and writes each poll as one transaction.
module ParkingDatabase
  DEFAULT_PATH = File.join(__dir__, 'parking.sqlite').freeze
  SCHEMA = File.join(__dir__, 'parking_schema.sql').freeze
  INSERT = 'INSERT INTO parking (name, available, total, created_at) VALUES (?, ?, ?, ?)'.freeze

  def self.path
    File.expand_path(ENV.fetch('DB_PATH', DEFAULT_PATH))
  end

  def self.create(path)
    SQLite3::Database.new(path) do |db|
      db.execute_batch(File.read(SCHEMA))
    end
  end

  def self.append(path, readings, recorded_at:)
    stamp = recorded_at.strftime('%Y-%m-%d %H:%M:%S.%6N')
    SQLite3::Database.new(path, flags: SQLite3::Constants::Open::READWRITE) do |db|
      db.busy_timeout = 5000
      # Keep read-only replay exports from blocking a poll's commit.
      mode = db.get_first_value('PRAGMA journal_mode = WAL')
      raise SQLite3::Exception, 'Could not enable SQLite WAL mode' unless mode == 'wal'

      db.transaction do
        readings.each { |reading| db.execute(INSERT, [*reading, stamp]) }
      end
    end
  end
end
