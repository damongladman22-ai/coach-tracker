import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { coachNameKey, classifyNewCoach, fillMissingFields } from '../lib/coachMatch'
import OwnerLayout from '../components/OwnerLayout'
import { matchesSchool } from '../lib/schoolMatch'

// US States list with full names
const US_STATES = [
  { code: 'AL', name: 'Alabama' },
  { code: 'AK', name: 'Alaska' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'AR', name: 'Arkansas' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'CT', name: 'Connecticut' },
  { code: 'DE', name: 'Delaware' },
  { code: 'DC', name: 'District of Columbia' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'IN', name: 'Indiana' },
  { code: 'IA', name: 'Iowa' },
  { code: 'KS', name: 'Kansas' },
  { code: 'KY', name: 'Kentucky' },
  { code: 'LA', name: 'Louisiana' },
  { code: 'ME', name: 'Maine' },
  { code: 'MD', name: 'Maryland' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'MN', name: 'Minnesota' },
  { code: 'MS', name: 'Mississippi' },
  { code: 'MO', name: 'Missouri' },
  { code: 'MT', name: 'Montana' },
  { code: 'NE', name: 'Nebraska' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NH', name: 'New Hampshire' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NM', name: 'New Mexico' },
  { code: 'NY', name: 'New York' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'ND', name: 'North Dakota' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OK', name: 'Oklahoma' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'RI', name: 'Rhode Island' },
  { code: 'SC', name: 'South Carolina' },
  { code: 'SD', name: 'South Dakota' },
  { code: 'TN', name: 'Tennessee' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VT', name: 'Vermont' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
  { code: 'WV', name: 'West Virginia' },
  { code: 'WI', name: 'Wisconsin' },
  { code: 'WY', name: 'Wyoming' }
]

function GenderBadge({ g }) {
  if (g !== 'M' && g !== 'W') return null
  const isW = g === 'W'
  return (
    <span
      className={`ml-2 text-xs font-medium px-2 py-0.5 rounded-full align-middle no-underline ${
        isW ? 'bg-rose-100 text-rose-700' : 'bg-sky-100 text-sky-700'
      }`}
    >
      {isW ? "Women's" : "Men's"}
    </span>
  )
}

export default function Schools({ session }) {
  const [schools, setSchools] = useState([])
  const [coaches, setCoaches] = useState({})
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [genderFilter, setGenderFilter] = useState('all') // 'all' | 'W' | 'M'
  const [expandedSchool, setExpandedSchool] = useState(null)
  const [showCoachForm, setShowCoachForm] = useState(null)
  const [coachFormData, setCoachFormData] = useState({ first_name: '', last_name: '', email: '', phone: '', title: '' })
  const [togglingActive, setTogglingActive] = useState(null) // coach id being toggled
  const [togglingSchoolActive, setTogglingSchoolActive] = useState(null) // school id being toggled
  const [showInactiveCoaches, setShowInactiveCoaches] = useState(true) // default ON for admin view
  // Show inactive schools by default for admins — they need visibility to
  // manage status. Toggle lets them hide the list when it gets noisy.
  // (Parent-facing Coach Directory uses the inverse default.)
  const [showInactiveSchools, setShowInactiveSchools] = useState(true)
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1)
  const ITEMS_PER_PAGE = 50
  
  // Add School state
  const [showAddSchool, setShowAddSchool] = useState(false)
  const [schoolFormData, setSchoolFormData] = useState({
    school: '',
    city: '',
    state: '',
    type: 'Public',
    conference: '',
    division: 'NCAA D1',
    program_gender: 'W',
    kind: 'college'
  })
  const [addingSchool, setAddingSchool] = useState(false)
  
  // Edit School state
  const [showEditSchool, setShowEditSchool] = useState(false)
  const [editingSchool, setEditingSchool] = useState(null)
  const [editSchoolFormData, setEditSchoolFormData] = useState({
    school: '',
    city: '',
    state: '',
    type: 'Public',
    conference: '',
    division: 'NCAA D1',
    coach_page_url: '',
    kind: 'college'
  })
  const [savingSchool, setSavingSchool] = useState(false)

  useEffect(() => {
    fetchSchools()
  }, [])

  const fetchSchools = async () => {
    // Fetch all schools in batches (Supabase default max is 1000)
    let allSchools = [];
    let from = 0;
    const batchSize = 1000;
    
    while (true) {
      const { data, error } = await supabase
        .from('schools')
        .select('*')
        .order('school')
        .range(from, from + batchSize - 1);
      
      if (error) {
        console.error('Error fetching schools:', error);
        break;
      }
      
      if (!data || data.length === 0) break;
      
      allSchools = [...allSchools, ...data];
      
      if (data.length < batchSize) break;
      from += batchSize;
    }
    
    setSchools(allSchools);
    setLoading(false);
  }

  const fetchCoaches = async (schoolId) => {
    if (coaches[schoolId]) return // Already loaded
    
    const { data } = await supabase
      .from('coaches')
      .select('*')
      .eq('school_id', schoolId)
      .order('last_name')
    
    setCoaches(prev => ({ ...prev, [schoolId]: data || [] }))
  }

  const toggleSchool = (schoolId) => {
    if (expandedSchool === schoolId) {
      setExpandedSchool(null)
    } else {
      setExpandedSchool(schoolId)
      fetchCoaches(schoolId)
    }
  }

  // A non-college row (federation / academy / club) is an attendance target,
  // not a programme: it has no division, conference or public/private type.
  // Stripping them here is what stops the UI recreating the mess this column
  // was added to fix -- a "US Soccer" row sitting in the directory as NCAA D1.
  const schoolPayload = (form) => (
    form.kind === 'college'
      ? form
      : { ...form, division: null, conference: null, type: null }
  )

  const addSchool = async () => {
    if (!schoolFormData.school.trim()) {
      alert('School name is required')
      return
    }
    
    setAddingSchool(true)
    const { data, error } = await supabase
      .from('schools')
      .insert([schoolPayload(schoolFormData)])
      .select()
      .single()
    
    if (error) {
      alert('Error adding school: ' + error.message)
    } else {
      // Add to local state
      setSchools(prev => [...prev, data].sort((a, b) => a.school.localeCompare(b.school)))
      setShowAddSchool(false)
      setSchoolFormData({
        school: '',
        city: '',
        state: '',
        type: 'Public',
        conference: '',
        division: 'NCAA D1',
        program_gender: 'W',
        kind: 'college'
      })
    }
    setAddingSchool(false)
  }

  const openEditSchool = (school, e) => {
    e.stopPropagation()
    setEditingSchool(school)
    setEditSchoolFormData({
      school: school.school || '',
      city: school.city || '',
      state: school.state || '',
      type: school.type || 'Public',
      conference: school.conference || '',
      division: school.division || 'NCAA D1',
      coach_page_url: school.coach_page_url || '',
      kind: school.kind || 'college'
    })
    setShowEditSchool(true)
  }

  const saveEditSchool = async () => {
    if (!editSchoolFormData.school.trim()) {
      alert('School name is required')
      return
    }
    
    setSavingSchool(true)
    const { data, error } = await supabase
      .from('schools')
      .update(schoolPayload(editSchoolFormData))
      .eq('id', editingSchool.id)
      .select()
      .single()
    
    if (error) {
      alert('Error updating school: ' + error.message)
    } else {
      // Update local state
      setSchools(prev => prev.map(s => s.id === editingSchool.id ? data : s).sort((a, b) => a.school.localeCompare(b.school)))
      setShowEditSchool(false)
      setEditingSchool(null)
    }
    setSavingSchool(false)
  }

  const addCoach = async (schoolId) => {
    // Admin add from the Schools page. source='manual' tags this row so the
    // Coach Refresh pipeline leaves it alone. See
    // PitchSide_Ingest_Pipeline_Reference.docx.
    //
    // Look first (src/lib/coachMatch.js): a coach who left and came back
    // already has an inactive record with their attendance history on it.
    // Switch that record back on rather than adding a second one.
    const first = coachFormData.first_name.trim()
    const last = coachFormData.last_name.trim()
    if (!first || !last) {
      alert('First and last name are required')
      return
    }

    const { data: atSchool, error: lookupError } = await supabase
      .from('coaches')
      .select('id, school_id, first_name, last_name, title, email, phone, is_active')
      .eq('school_id', schoolId)
    if (lookupError) {
      alert('Error checking for an existing record: ' + lookupError.message)
      return
    }

    const key = coachNameKey(schoolId, first, last)
    const result = classifyNewCoach(
      (atSchool || []).filter(c => coachNameKey(c.school_id, c.first_name, c.last_name) === key)
    )

    if (result.status === 'active') {
      alert(`${first} ${last} is already listed as an active coach for this program.`)
      return
    }
    if (result.status === 'ambiguous') {
      alert(`${result.count} inactive records for ${first} ${last} already exist for this program. Merge them in Dedup Coaches first.`)
      return
    }

    let saved
    if (result.status === 'inactive') {
      saved = await supabase
        .from('coaches')
        .update({ is_active: true, ...fillMissingFields(result.coach, coachFormData) })
        .eq('id', result.coach.id)
    } else {
      saved = await supabase
        .from('coaches')
        .insert([{
          school_id: schoolId,
          first_name: first,
          last_name: last,
          email: coachFormData.email.trim() || null,
          phone: coachFormData.phone.trim() || null,
          title: coachFormData.title.trim() || null,
          source: 'manual'
        }])
    }

    if (saved.error) {
      alert('Error saving coach: ' + saved.error.message)
      return
    }

    if (result.status === 'inactive') {
      alert(`${first} ${last} already had a record for this program (marked inactive). It has been switched back on, with its attendance history kept.`)
    }
    setShowCoachForm(null)
    setCoachFormData({ first_name: '', last_name: '', email: '', phone: '', title: '' })
    // Refresh coaches for this school
    const { data } = await supabase
      .from('coaches')
      .select('*')
      .eq('school_id', schoolId)
      .order('last_name')
    setCoaches(prev => ({ ...prev, [schoolId]: data || [] }))
  }

  const toggleCoachActive = async (coach, schoolId) => {
    const isCurrentlyActive = coach.is_active !== false
    const nextActive = !isCurrentlyActive

    if (isCurrentlyActive) {
      const ok = confirm(
        `Mark ${coach.first_name} ${coach.last_name} as no longer at this school?\n\nTheir attendance history will be preserved. You can undo this later.`
      )
      if (!ok) return
    }

    setTogglingActive(coach.id)
    try {
      // source='manual': admin is asserting this coach's lifecycle — the
      // Coach Refresh pipeline must not reverse it on the next scrape.
      const { error } = await supabase
        .from('coaches')
        .update({ is_active: nextActive, source: 'manual' })
        .eq('id', coach.id)

      if (error) throw error

      // Update local state - keep the coach in the list, just toggle the flag
      setCoaches(prev => ({
        ...prev,
        [schoolId]: (prev[schoolId] || []).map(c =>
          c.id === coach.id ? { ...c, is_active: nextActive, source: 'manual' } : c
        )
      }))
    } catch (err) {
      alert('Error updating: ' + err.message)
    } finally {
      setTogglingActive(null)
    }
  }

  // Mark a school inactive (program cut / suspended / school closed) or
  // restore it. Independent of coaches.is_active — does NOT auto-cascade
  // to the school's coaches. After marking inactive, the admin can
  // separately decide what to do with each coach (reassign, mark
  // inactive, leave alone). Confirmation dialog spells this out so the
  // admin doesn't expect the cascade.
  const toggleSchoolActive = async (school, e) => {
    e.stopPropagation()
    const isCurrentlyActive = school.is_active !== false
    const nextActive = !isCurrentlyActive

    if (isCurrentlyActive) {
      const ok = confirm(
        `Mark "${school.school}" as inactive?\n\n` +
        `Use this when the women's soccer program no longer exists ` +
        `(cut, suspended, school closed). The school will be hidden ` +
        `from the public Coach Directory and parent search.\n\n` +
        `Note: Coaches at this school are NOT automatically marked ` +
        `inactive. You can mark them individually after.\n\n` +
        `Historical attendance is preserved. You can undo this later.`
      )
      if (!ok) return
    }

    setTogglingSchoolActive(school.id)
    try {
      const { error } = await supabase
        .from('schools')
        .update({ is_active: nextActive })
        .eq('id', school.id)

      if (error) throw error

      setSchools(prev => prev.map(s =>
        s.id === school.id ? { ...s, is_active: nextActive } : s
      ))
    } catch (err) {
      alert('Error updating: ' + err.message)
    } finally {
      setTogglingSchoolActive(null)
    }
  }

  // Active filter applied before the search filter so the inactive
  // count we surface in the toggle label reflects the full DB, not
  // just rows matching the current search. Treat undefined/null
  // is_active as TRUE (pre-migration rows default to active).
  const inactiveSchoolCount = schools.filter(s => s.is_active === false).length

  const term = search.trim().toLowerCase()
  const genderSynonym = { women: 'W', womens: 'W', woman: 'W', men: 'M', mens: 'M', man: 'M' }[term]

  const filteredSchools = schools.filter(school => {
    // Hide inactive schools when toggle is off
    if (!showInactiveSchools && school.is_active === false) return false
    // Gender filter (dropdown)
    if (genderFilter !== 'all' && school.program_gender !== genderFilter) return false
    if (!term) return true
    // Typing a gender word ("men"/"women") filters by gender (whole-term match,
    // so "men" doesn't accidentally hit "women's")
    if (genderSynonym) return school.program_gender === genderSynonym
    // Name matching comes from the shared matcher, so this page gains
    // abbreviations and typo tolerance. State and conference stay as plain
    // substring tests on purpose: the shared scorer treats state as a prefix
    // match, which would NARROW this page -- "carolina" currently finds North
    // Carolina schools and must keep doing so.
    return (
      matchesSchool(school, term, { fields: ['name'] }) ||
      school.state?.toLowerCase().includes(term) ||
      school.conference?.toLowerCase().includes(term)
    )
  })

  // Pagination calculations
  const totalPages = Math.ceil(filteredSchools.length / ITEMS_PER_PAGE)
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE
  const displayedSchools = filteredSchools.slice(startIndex, startIndex + ITEMS_PER_PAGE)

  // Reset to page 1 when search changes
  const handleSearchChange = (e) => {
    setSearch(e.target.value)
    setCurrentPage(1)
  }

  // Change page and scroll to top
  const goToPage = (page) => {
    setCurrentPage(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <OwnerLayout session={session} title="Schools & Coaches">
      {/* Search and Add School */}
      <div className="mb-3 flex flex-col md:flex-row gap-4">
        <input
          type="text"
          value={search}
          onChange={handleSearchChange}
          className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="Search by name, state, conference, or 'men' / 'women'..."
        />
        <select
          value={genderFilter}
          onChange={(e) => {
            setGenderFilter(e.target.value)
            setCurrentPage(1)
          }}
          className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          aria-label="Filter by program gender"
        >
          <option value="all">All genders</option>
          <option value="W">Women's</option>
          <option value="M">Men's</option>
        </select>
        <button
          onClick={() => setShowAddSchool(true)}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          + Add School
        </button>
      </div>

      {/* Inactive-schools toggle.
          Defaults ON for admins (need visibility to manage status).
          Count surfaces how many inactive rows exist so the admin
          knows whether the toggle is doing anything. */}
      <div className="mb-6">
        <label className="inline-flex items-center gap-2 cursor-pointer text-sm text-gray-700">
          <input
            type="checkbox"
            checked={showInactiveSchools}
            onChange={(e) => {
              setShowInactiveSchools(e.target.checked)
              setCurrentPage(1)
            }}
            className="w-4 h-4 rounded text-blue-600"
          />
          Show inactive schools
          {inactiveSchoolCount > 0 && (
            <span className="text-gray-500">({inactiveSchoolCount} inactive)</span>
          )}
        </label>
      </div>

      {/* Add School Modal */}
      {showAddSchool && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md mx-4">
            <h2 className="text-lg font-semibold mb-4">Add New School</h2>
            
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">School Name *</label>
                <input
                  type="text"
                  value={schoolFormData.school}
                  onChange={(e) => setSchoolFormData({ ...schoolFormData, school: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="e.g., University of Missouri"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
                  <input
                    type="text"
                    value={schoolFormData.city}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, city: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                    placeholder="e.g., Columbia"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">State</label>
                  <select
                    value={schoolFormData.state}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, state: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="">Select State...</option>
                    {US_STATES.map(state => (
                      <option key={state.code} value={state.name}>{state.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Program</label>
                  <select
                    value={schoolFormData.program_gender}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, program_gender: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="W">Women's</option>
                    <option value="M">Men's</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Kind</label>
                  <select
                    value={schoolFormData.kind}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, kind: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="college">College</option>
                    <option value="federation">Federation</option>
                    <option value="academy">Academy</option>
                    <option value="club">Club</option>
                  </select>
                  {schoolFormData.kind !== 'college' && (
                    <p className="mt-1 text-xs text-gray-500">
                      Attendance target only. Division, conference and type are cleared,
                      and it is hidden from the directory and the assistant.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
                  <select
                    value={schoolFormData.type}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, type: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="Public">Public</option>
                    <option value="Private">Private</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Division</label>
                  <select
                    value={schoolFormData.division}
                    onChange={(e) => setSchoolFormData({ ...schoolFormData, division: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="NCAA D1">NCAA D1</option>
                    <option value="NCAA D2">NCAA D2</option>
                    <option value="NCAA D3">NCAA D3</option>
                    <option value="NAIA">NAIA</option>
                    <option value="JC">Junior College</option>
                  </select>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Conference</label>
                <input
                  type="text"
                  value={schoolFormData.conference}
                  onChange={(e) => setSchoolFormData({ ...schoolFormData, conference: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="e.g., SEC"
                />
              </div>
            </div>
            
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setShowAddSchool(false)}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={addSchool}
                disabled={addingSchool}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-blue-400"
              >
                {addingSchool ? 'Adding...' : 'Add School'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit School Modal */}
      {showEditSchool && editingSchool && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md mx-4">
            <h2 className="text-lg font-semibold mb-4">
              Edit School
              <GenderBadge g={editingSchool.program_gender} />
            </h2>
            
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">School Name *</label>
                <input
                  type="text"
                  value={editSchoolFormData.school}
                  onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, school: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="e.g., University of Missouri"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
                  <input
                    type="text"
                    value={editSchoolFormData.city}
                    onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, city: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                    placeholder="e.g., Columbia"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">State</label>
                  <select
                    value={editSchoolFormData.state}
                    onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, state: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="">Select State...</option>
                    {US_STATES.map(state => (
                      <option key={state.code} value={state.name}>{state.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Kind</label>
                <select
                  value={editSchoolFormData.kind}
                  onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, kind: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                >
                  <option value="college">College</option>
                  <option value="federation">Federation</option>
                  <option value="academy">Academy</option>
                  <option value="club">Club</option>
                </select>
                {editSchoolFormData.kind !== 'college' && (
                  <p className="mt-1 text-xs text-gray-500">
                    Attendance target only. Division, conference and type are cleared on save.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
                  <select
                    value={editSchoolFormData.type}
                    onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, type: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="Public">Public</option>
                    <option value="Private">Private</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Division</label>
                  <select
                    value={editSchoolFormData.division}
                    onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, division: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  >
                    <option value="NCAA D1">NCAA D1</option>
                    <option value="NCAA D2">NCAA D2</option>
                    <option value="NCAA D3">NCAA D3</option>
                    <option value="NAIA">NAIA</option>
                    <option value="JC">Junior College</option>
                  </select>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Conference</label>
                <input
                  type="text"
                  value={editSchoolFormData.conference}
                  onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, conference: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="e.g., SEC"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Coach Staff Page URL</label>
                <input
                  type="url"
                  value={editSchoolFormData.coach_page_url}
                  onChange={(e) => setEditSchoolFormData({ ...editSchoolFormData, coach_page_url: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="https://athletics.example.edu/sports/womens-soccer/coaches"
                />
                <p className="mt-1 text-xs text-gray-500">
                  The page the refresh pipeline scrapes for this school's coaching staff. Leave blank to let
                  discovery find it. (Roster / commit URLs for College Profiles will be added separately.)
                </p>
              </div>
            </div>
            
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => {
                  setShowEditSchool(false)
                  setEditingSchool(null)
                }}
                className="flex-1 px-4 py-2 bg-gray-200 text-gray-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={saveEditSchool}
                disabled={savingSchool}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-blue-400"
              >
                {savingSchool ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="mb-4 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
        <div className="text-sm text-gray-600">
          {search.trim() 
            ? `Found ${filteredSchools.length} schools matching "${search}"`
            : `${schools.length} schools in database`
          }
        </div>
        {totalPages > 1 && (
          <div className="text-sm text-gray-500">
            Showing {startIndex + 1}-{Math.min(startIndex + ITEMS_PER_PAGE, filteredSchools.length)} of {filteredSchools.length}
          </div>
        )}
      </div>

      {loading ? (
        <div className="text-center py-8">Loading...</div>
      ) : (
        <div className="space-y-2">
          {displayedSchools.map((school) => {
            const isActive = school.is_active !== false
            return (
            <div
              key={school.id}
              className={`bg-white rounded-lg shadow-md overflow-hidden ${isActive ? '' : 'opacity-60'}`}
            >
              <div 
                className="p-4 cursor-pointer hover:bg-gray-50 flex justify-between items-center"
                onClick={() => toggleSchool(school.id)}
              >
                <div className="flex-1">
                  <h3 className={`font-semibold text-gray-900 ${isActive ? '' : 'line-through'}`}>
                    {school.school}
                    <GenderBadge g={school.program_gender} />
                    {!isActive && (
                      <span className="ml-2 text-xs font-normal bg-gray-200 text-gray-700 px-2 py-0.5 rounded-full no-underline align-middle">
                        Inactive
                      </span>
                    )}
                  </h3>
                  <p className="text-sm text-gray-600">
                    {school.city}, {school.state} • {school.division} • {school.conference}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={(e) => openEditSchool(school, e)}
                    className="text-blue-600 hover:text-blue-800 hover:bg-blue-50 text-sm px-3 py-2 rounded-lg"
                  >
                    Edit
                  </button>
                  <button
                    onClick={(e) => toggleSchoolActive(school, e)}
                    disabled={togglingSchoolActive === school.id}
                    className={`text-sm px-3 py-2 rounded-lg disabled:opacity-50 ${
                      isActive
                        ? 'text-orange-600 hover:text-orange-800 hover:bg-orange-50'
                        : 'text-green-600 hover:text-green-800 hover:bg-green-50'
                    }`}
                    title={isActive ? 'Mark this school inactive (program no longer exists)' : 'Restore this school to active'}
                  >
                    {togglingSchoolActive === school.id
                      ? '...'
                      : isActive ? 'Mark Inactive' : 'Mark Active'}
                  </button>
                  {/* Delete intentionally not exposed in UI. Schools are a
                      product-level shared resource — deletion cascades
                      through every club's coach and attendance history.
                      Use Mark Inactive instead. For genuine data errors
                      (dedup misses, wrong imports), drop the row via
                      Supabase SQL Editor (service_role). */}
                  <span className="text-gray-400 ml-2 p-2">
                    {expandedSchool === school.id ? '▼' : '▶'}
                  </span>
                </div>
              </div>

              {expandedSchool === school.id && (
                <div className="border-t px-4 py-3 bg-gray-50">
                  <div className="flex justify-between items-center mb-3">
                    <h4 className="font-medium text-sm">Coaches</h4>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setShowCoachForm(school.id)
                      }}
                      className="text-blue-600 hover:text-blue-800 text-sm"
                    >
                      + Add Coach
                    </button>
                  </div>

                  {showCoachForm === school.id && (
                    <div className="bg-white rounded p-3 mb-3 border">
                      <div className="grid grid-cols-2 gap-2 mb-2">
                        <input
                          type="text"
                          value={coachFormData.first_name}
                          onChange={(e) => setCoachFormData({ ...coachFormData, first_name: e.target.value })}
                          className="px-3 py-2 border border-gray-300 rounded text-sm"
                          placeholder="First name"
                          onClick={(e) => e.stopPropagation()}
                        />
                        <input
                          type="text"
                          value={coachFormData.last_name}
                          onChange={(e) => setCoachFormData({ ...coachFormData, last_name: e.target.value })}
                          className="px-3 py-2 border border-gray-300 rounded text-sm"
                          placeholder="Last name"
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-2">
                        <input
                          type="text"
                          value={coachFormData.title}
                          onChange={(e) => setCoachFormData({ ...coachFormData, title: e.target.value })}
                          className="px-3 py-2 border border-gray-300 rounded text-sm"
                          placeholder="Title (e.g., Head Coach)"
                          onClick={(e) => e.stopPropagation()}
                        />
                        <input
                          type="email"
                          value={coachFormData.email}
                          onChange={(e) => setCoachFormData({ ...coachFormData, email: e.target.value })}
                          className="px-3 py-2 border border-gray-300 rounded text-sm"
                          placeholder="Email"
                          onClick={(e) => e.stopPropagation()}
                        />
                        <input
                          type="tel"
                          value={coachFormData.phone}
                          onChange={(e) => setCoachFormData({ ...coachFormData, phone: e.target.value })}
                          className="px-3 py-2 border border-gray-300 rounded text-sm"
                          placeholder="Phone"
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                      <div className="flex space-x-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            addCoach(school.id)
                          }}
                          className="bg-blue-600 text-white px-3 py-1 rounded text-sm hover:bg-blue-700"
                        >
                          Add
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setShowCoachForm(null)
                            setCoachFormData({ first_name: '', last_name: '', email: '', phone: '', title: '' })
                          }}
                          className="bg-gray-200 text-gray-700 px-3 py-1 rounded text-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {coaches[school.id]?.length > 0 ? (
                    <>
                      {/* Filter toggle - only show if there are inactive coaches */}
                      {coaches[school.id].some(c => c.is_active === false) && (
                        <label className="flex items-center gap-2 mb-2 text-xs text-gray-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showInactiveCoaches}
                            onChange={(e) => {
                              e.stopPropagation()
                              setShowInactiveCoaches(e.target.checked)
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 rounded"
                          />
                          Show inactive coaches
                        </label>
                      )}
                      <div className="space-y-2">
                        {coaches[school.id]
                          .filter(coach => showInactiveCoaches || coach.is_active !== false)
                          .map((coach) => {
                            const isActive = coach.is_active !== false
                            return (
                          <div
                            key={coach.id}
                            className={`flex justify-between items-start py-2 border-b border-gray-100 last:border-0 ${!isActive ? 'opacity-60' : ''}`}
                          >
                          <div>
                            <div className="text-sm font-medium">
                              <span className={!isActive ? 'line-through decoration-gray-400 text-gray-500' : ''}>
                                {coach.first_name} {coach.last_name}
                              </span>
                              {coach.title && (
                                <span className="text-gray-500 font-normal ml-1">({coach.title})</span>
                              )}
                              {!isActive && (
                                <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-gray-200 text-gray-700">
                                  Inactive
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-gray-500 flex flex-wrap gap-2 mt-0.5">
                              {coach.email && (
                                <a 
                                  href={`mailto:${coach.email}`} 
                                  className="text-blue-600 hover:text-blue-800"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {coach.email}
                                </a>
                              )}
                              {coach.phone && (
                                <a 
                                  href={`tel:${coach.phone}`} 
                                  className="text-gray-600 hover:text-gray-800"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {coach.phone}
                                </a>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleCoachActive(coach, school.id)
                              }}
                              disabled={togglingActive === coach.id}
                              className={`text-xs px-2 py-1 rounded ${
                                isActive
                                  ? 'text-amber-700 hover:bg-amber-50'
                                  : 'text-green-700 hover:bg-green-50'
                              } disabled:opacity-50`}
                              title={isActive ? 'Mark as no longer at this school (preserves attendance history)' : 'Mark as active at this school'}
                            >
                              {togglingActive === coach.id
                                ? '...'
                                : isActive ? 'Mark Inactive' : 'Mark Active'}
                            </button>
                            {/* Delete intentionally not exposed. Coaches are
                                a product-level shared resource across all
                                clubs — deleting cascades through every
                                club's attendance history. Use Mark Inactive
                                instead. Genuine data errors get cleaned via
                                SQL Editor. */}
                          </div>
                        </div>
                            )
                          })}
                      </div>
                    </>
                  ) : (
                    <p className="text-gray-500 text-sm">No coaches added yet.</p>
                  )}
                </div>
              )}
            </div>
            )
          })}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2 py-4 mt-4 border-t">
              <button
                onClick={() => goToPage(1)}
                disabled={currentPage === 1}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                First
              </button>
              <button
                onClick={() => goToPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                ← Prev
              </button>
              
              <div className="flex items-center gap-2 px-2">
                <span className="text-sm text-gray-600">Page</span>
                <select
                  value={currentPage}
                  onChange={(e) => goToPage(Number(e.target.value))}
                  className="px-2 py-1 border rounded text-sm"
                >
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                    <option key={page} value={page}>{page}</option>
                  ))}
                </select>
                <span className="text-sm text-gray-600">of {totalPages}</span>
              </div>
              
              <button
                onClick={() => goToPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Next →
              </button>
              <button
                onClick={() => goToPage(totalPages)}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Last
              </button>
            </div>
          )}

          {filteredSchools.length === 0 && search.trim() && (
            <div className="text-center py-8 text-gray-500">
              No schools found matching "{search}".
              <button
                onClick={() => setShowAddSchool(true)}
                className="block mx-auto mt-2 text-blue-600 hover:text-blue-700"
              >
                + Add this school
              </button>
            </div>
          )}
        </div>
      )}
    </OwnerLayout>
  )
}
