# Canvas Course Search

* Author: Matt Zhen (with assistance from Claude Sonnet 4.6)
* Class: CS408 Section 4001
* Semester: Spring 2026

## Description
Currently the tool can get the full list of courses you're enrolled in. It can also get your full list
of assignments, either across all courses or course specific.

## Demo
![Demo](assets/demo.gif)

# Setup Instructions
It is assumed the user has node installed prior to these steps.
1. git clone https://github.com/mattzhen/Canvas-API-Fun.git
2. cd Canvas-Api-Fun
3. Create a .env file following the example .env.example
4. npm install

## Commands
```
node canvas.js search [keyword]
```
Without entering a keyword, the full list of enrolled and active courses is shown. With the keyword,
courses containing said keyword are shown.
```
node canvas.js assignments [courseName]
    "-b, --bucket <bucket>",
    "Filter: past | overdue | undated | ungraded | unsubmitted | upcoming | future"
```
Without entering a specific course, returns courses that have no assignments older than six months.
Since no semester long course would have assignments older than six months. When provided a course name,
returns assignments for that course if no other courses match it. If there are multiple similar courses,
the user selects the one they want output for.

## Endpoints
The endpoints used were /api/v1/courses and /api/v1/courses/:id/assignments.

## Reflection
Honestly for this assignment, I got pretty familiar with using Claude. Besides that though, I learned a few
things about the Canvas API. Honestly I kinda expected them to track course end date, but often that field
went unspecified. Plus figuring out how to filter relevant assignments when we don't know the end date of a
course was rough. I tried filtering by oldest assignment, but that didn't work out for classes that didn't
set due dates for any assignments (in my case it was art history). 

While working with Claude, I repeatedly had to tell it what would or wouldn't be useful for a student to see.
For example, deleted or unpublished assignments. A student wouldn't reasonably see that, yet it kept it as
it's own case. If I had more time, I'd try to understand more of the functionalities of the API keys. Possibly
include more options on the assignment specifications, or figure out a way to properly filter out old courses.
As it is now though, it should meet requirements.
