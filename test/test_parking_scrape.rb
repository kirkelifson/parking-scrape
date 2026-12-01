require 'fileutils'
require 'logger'
require 'minitest/autorun'
require 'stringio'
require 'tmpdir'
require_relative '../parking_scrape'

class ParkingScrapeTest < Minitest::Test
  GARAGE_TABLE = <<~HTML.freeze
    <table><tr><td>Other data</td><td>1</td><td>2</td></tr></table>
    <table id="OccupancyOutput">
      <thead><tr><th>Garage</th><th>Avail</th><th>Total</th></tr></thead>
      <tr><td> Driver's Garage </td><td>1,100</td><td>1,647</td><td>33%</td></tr>
      <tr><td>Garage B</td><td>0</td><td>1289</td><td>100%</td></tr>
    </table>
  HTML

  def setup
    @dir = Dir.mktmpdir
    @db = File.join(@dir, 'parking.sqlite')
    @log = StringIO.new
    @logger = Logger.new(@log)
    @stamp = Time.new(2025, 9, 16, 8, 15, 30, '-04:00')
    ParkingDatabase.create(@db)
  end

  def teardown
    FileUtils.remove_entry(@dir)
  end

  def test_poll_writes_names_counts_and_one_wall_clock_to_sqlite
    record(GARAGE_TABLE)

    expected = [["Driver's Garage", 1100, 1647, '2025-09-16 08:15:30.000000'],
                ['Garage B', 0, 1289, '2025-09-16 08:15:30.000000']]
    assert_equal expected, readings
  end

  def test_malformed_row_is_logged_without_losing_other_readings
    record('<table id="OccupancyOutput">' \
           '<tr><td>Garage A</td><td>--</td><td>1647</td></tr>' \
           '<tr><td>Garage B</td><td>0</td><td>1289</td></tr></table>')

    assert_equal ['Garage B'], readings.map(&:first)
    assert_includes @log.string, 'Garage A'
  end

  def test_empty_poll_fails_instead_of_looking_successful
    assert_raises(ParkingScrape::NoReadings) { record('<table id="OccupancyOutput"></table>') }
    assert_empty readings
  end

  def test_records_numeric_outage_markers_for_the_replay
    record('<table id="OccupancyOutput"><tr><td>Garage B Out of Service</td><td>0</td><td>0</td></tr></table>')

    assert_equal ['Garage B Out of Service', 0, 0], readings.first.first(3)
  end

  def test_failed_insert_rolls_back_the_entire_poll
    assert_raises(SQLite3::ConstraintException) do
      ParkingDatabase.append(@db, [['Garage A', 1, 2], ['Garage B', nil, 2]], recorded_at: @stamp)
    end
    assert_empty readings
  end

  def test_next_poll_can_commit_during_a_replay_read_transaction
    record(GARAGE_TABLE)
    reader = SQLite3::Database.new(@db)
    reader.transaction do
      assert_equal 2, reader.get_first_value('SELECT count(*) FROM parking')
      record(GARAGE_TABLE)
      assert_equal 2, reader.get_first_value('SELECT count(*) FROM parking')
    end
    assert_equal 4, readings.length
  ensure
    reader&.close
  end

  def test_missing_database_is_not_created_by_the_scraper
    File.delete(@db)
    html = '<table id="OccupancyOutput"><tr><td>Garage A</td><td>1</td><td>2</td></tr></table>'

    assert_raises(SQLite3::CantOpenException) { record(html) }
    refute File.exist?(@db)
  end

  private

  def record(html)
    ParkingScrape.record(html, db_path: @db, recorded_at: @stamp, logger: @logger)
  end

  def readings
    db = SQLite3::Database.new(@db)
    db.execute('SELECT name, available, total, created_at FROM parking ORDER BY id')
  ensure
    db&.close
  end
end
