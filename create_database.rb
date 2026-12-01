require 'dotenv'
require_relative 'parking_database'

Dotenv.load

begin
  path = ParkingDatabase.path
  ParkingDatabase.create(path)
  puts "SQLite parking database ready at #{path}"
rescue SQLite3::Exception, SystemCallError => e
  warn e.message
  exit 1
end
