require 'dotenv'
require 'ferrum'
require 'logger'
require 'nokogiri'
require_relative 'parking_database'

# Reads garage counts from UCF's rendered availability table.
module ParkingScrape
  DEFAULT_URL = 'https://parking.ucf.edu/resources/garage-availability/'.freeze
  GARAGE_ROWS = 'table#OccupancyOutput > tbody > tr'.freeze
  COUNT_FORMAT = /\A-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)\z/
  class NoReadings < StandardError; end

  def self.fetch_html(url)
    browser = Ferrum::Browser.new
    page = browser.create_page
    page.go_to(url)
    page.network.wait_idle(timeout: 5)
    page.html
  ensure
    browser&.quit
  end

  def self.count(text)
    Integer(text.delete(','), 10) if text&.match?(COUNT_FORMAT)
  end

  def self.parse_row(row, logger)
    cells = row.element_children.select { |cell| cell.name == 'td' }
    name, available_text, total_text = cells.first(3).map { |cell| cell.text.strip }
    return unless name # A header row has no data cells.

    available = count(available_text)
    total = count(total_text)
    return [name, available, total] if !name.empty? && available && total

    logger.warn "Skipping malformed garage row: #{[name, available_text, total_text].inspect}"
    nil
  end

  def self.record(html, db_path:, recorded_at:, logger:)
    readings = Nokogiri::HTML5(html).css(GARAGE_ROWS).filter_map { |row| parse_row(row, logger) }
    raise NoReadings, 'No garage readings in the UCF parking table' if readings.empty?

    readings.each { |name, available, total| logger.debug "#{name}\t#{available}\t#{total}" }
    ParkingDatabase.append(db_path, readings, recorded_at: recorded_at)
    logger.info "Recorded #{readings.length} garage readings"
  end
end

if $PROGRAM_NAME == __FILE__
  logger = Logger.new($stdout)
  begin
    Dotenv.load
    logger.level = ENV.fetch('LOG_LEVEL', 'warn')
    ENV['TZ'] ||= 'America/New_York'
    html = ParkingScrape.fetch_html(ENV.fetch('URL', ParkingScrape::DEFAULT_URL))
    ParkingScrape.record(html, db_path: ParkingDatabase.path, recorded_at: Time.now, logger: logger)
  rescue ArgumentError, Ferrum::Error, ParkingScrape::NoReadings, SQLite3::Exception, SystemCallError => e
    logger.error e.message
    exit 1
  end
end
