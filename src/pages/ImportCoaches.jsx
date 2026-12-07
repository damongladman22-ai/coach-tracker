import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import OwnerLayout from '../components/OwnerLayout';
import GenderBadge from '../components/GenderBadge';
import { programGenderLabel } from '../lib/lookups';
import { resolveSchool } from '../lib/resolveSchool';
import { coachNameKey, indexCoachesByName, classifyNewCoach } from '../lib/coachMatch';
import * as XLSX from 'xlsx';

/**
 * Bulk Coach Import Page
 * 
 * Supports Excel (.xlsx, .xls) and CSV files
 * Auto-detects columns and fuzzy-matches school names
 * 
 * Two modes:
 * - Add New Coaches: Import coaches that don't exist yet
 * - Update Existing Coaches: Update contact info for existing coaches
 *
 * Gender:
 * Import is scoped to ONE program_gender per session. Admin picks 'W' or 'M'
 * at the top; school matching, school-row dropdowns, and inserts all operate
 * within that gender so men's coaches never end up FK'd to women's schools
 * (and vice versa).
 *
 * Performance optimized with pagination for large imports
 */

const ROWS_PER_PAGE = 50;

export default function ImportCoaches({ session }) {
  const navigate = useNavigate();
  
  // Import mode: 'add' or 'update'
  const [importMode, setImportMode] = useState('add');

  // Program gender for this import session: 'W' (default, back-compat) or 'M'.
  // Determines which schools are loaded and used for matching.
  const [importGender, setImportGender] = useState('W');
  
  // Schools from database (filtered to importGender)
  const [schools, setSchools] = useState([]);
  const [schoolsLoading, setSchoolsLoading] = useState(true);
  
  // Existing coaches (for update mode)
  const [existingCoaches, setExistingCoaches] = useState([]);
  const [coachesLoading, setCoachesLoading] = useState(false);
  
  // File parsing state
  const [file, setFile] = useState(null);
  const [parsedData, setParsedData] = useState(null);
  const [columns, setColumns] = useState([]);
  
  // Column mapping
  const [schoolColumn, setSchoolColumn] = useState('');
  const [firstNameColumn, setFirstNameColumn] = useState('');
  const [lastNameColumn, setLastNameColumn] = useState('');
  const [fullNameColumn, setFullNameColumn] = useState('');
  const [useFullName, setUseFullName] = useState(false);
  
  // Contact info columns
  const [emailColumn, setEmailColumn] = useState('');
  const [phoneColumn, setPhoneColumn] = useState('');
  const [titleColumn, setTitleColumn] = useState('');
  
  // Update mode options
  const [updateOnlyBlanks, setUpdateOnlyBlanks] = useState(true);
  
  // Preview state
  const [preview, setPreview] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  
  // Filter state for preview
  const [showOnlyUnmatched, setShowOnlyUnmatched] = useState(false);

  // Load schools on mount (and whenever importGender changes)
  useEffect(() => {
    async function loadSchools() {
      setSchoolsLoading(true);
      let allSchools = [];
      let from = 0;
      const batchSize = 1000;
      
      while (true) {
        const { data, error } = await supabase
          .from('schools')
          // kind = 'college': non-college rows (US Soccer, Everton Academy) are
          // attendance targets only and must not be import targets.
          .select('id, school, city, state, division, program_gender')
          .eq('kind', 'college')
          .eq('program_gender', importGender)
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
      setSchoolsLoading(false);
    }
    loadSchools();
  }, [importGender]);

  // Load existing coaches when update mode is selected (filtered by importGender)
  useEffect(() => {
    async function loadExistingCoaches() {
      if (importMode !== 'update') return;
      
      setCoachesLoading(true);
      let allCoaches = [];
      let from = 0;
      const batchSize = 1000;
      
      while (true) {
        const { data, error } = await supabase
          .from('coaches')
          .select('id, first_name, last_name, school_id, email, phone, title, schools!inner(school, program_gender)')
          .eq('schools.program_gender', importGender)
          .range(from, from + batchSize - 1);
        
        if (error) {
          console.error('Error fetching coaches:', error);
          break;
        }
        
        if (!data || data.length === 0) break;
        
        allCoaches = [...allCoaches, ...data];
        
        if (data.length < batchSize) break;
        from += batchSize;
      }
      
      setExistingCoaches(allCoaches);
      setCoachesLoading(false);
    }
    loadExistingCoaches();
  }, [importMode, importGender]);

  /**
   * Resolve an imported school name to one school, or to nothing.
   *
   * This used to be fifty lines of private matching rules with their own
   * ten-entry alias map -- the sixth school matcher in the app, and the only
   * one that writes. It is now the shared resolver, which reads the same
   * school_aliases table the search boxes read and, unlike what it replaces,
   * REFUSES TO GUESS. See src/lib/resolveSchool.js for the measurement.
   *
   * Returns { school, confidence: 'exact' | 'high' } or null. There is no
   * 'medium' or 'low' any more: a row that does not resolve is a row for a
   * human, not a row for the first school sharing a four-letter word.
   */
  const findSchoolMatch = useCallback(
    (searchName) => resolveSchool(searchName, schools),
    [schools]
  );

  // Parse uploaded file
  const handleFileUpload = async (e) => {
    const uploadedFile = e.target.files[0];
    if (!uploadedFile) return;
    
    setFile(uploadedFile);
    setParsedData(null);
    setPreview(null);
    setImportResult(null);
    setCurrentPage(1);
    
    try {
      const data = await uploadedFile.arrayBuffer();
      const workbook = XLSX.read(data);
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const jsonData = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
      
      if (jsonData.length < 2) {
        alert('File appears to be empty or has no data rows');
        return;
      }
      
      // First row is headers
      const headers = jsonData[0].map(h => String(h || '').trim());
      const rows = jsonData.slice(1).filter(row => row.some(cell => cell));
      
      setColumns(headers);
      setParsedData(rows);
      
      // Auto-detect columns
      const lowerHeaders = headers.map(h => h.toLowerCase());
      
      // School column
      const schoolIdx = lowerHeaders.findIndex(h => 
        h.includes('school') || h.includes('college') || h.includes('university')
      );
      if (schoolIdx >= 0) setSchoolColumn(headers[schoolIdx]);
      
      // Name columns
      const firstIdx = lowerHeaders.findIndex(h => 
        h.includes('first') && h.includes('name')
      );
      const lastIdx = lowerHeaders.findIndex(h => 
        h.includes('last') && h.includes('name')
      );
      const fullIdx = lowerHeaders.findIndex(h => 
        (h.includes('coach') || h.includes('name')) && !h.includes('first') && !h.includes('last')
      );
      
      if (firstIdx >= 0) setFirstNameColumn(headers[firstIdx]);
      if (lastIdx >= 0) setLastNameColumn(headers[lastIdx]);
      if (fullIdx >= 0) setFullNameColumn(headers[fullIdx]);
      
      // Email column
      const emailIdx = lowerHeaders.findIndex(h => 
        h.includes('email') || h.includes('e-mail')
      );
      if (emailIdx >= 0) setEmailColumn(headers[emailIdx]);
      
      // Phone column
      const phoneIdx = lowerHeaders.findIndex(h => 
        h.includes('phone') || h.includes('tel') || h.includes('mobile')
      );
      if (phoneIdx >= 0) setPhoneColumn(headers[phoneIdx]);
      
      // Title column
      const titleIdx = lowerHeaders.findIndex(h => 
        h.includes('title') || h.includes('position') || h.includes('role')
      );
      if (titleIdx >= 0) setTitleColumn(headers[titleIdx]);
      
      // Decide which name mode to use
      if (firstIdx >= 0 && lastIdx >= 0) {
        setUseFullName(false);
      } else if (fullIdx >= 0) {
        setUseFullName(true);
      }
      
    } catch (err) {
      console.error('Error parsing file:', err);
      alert('Error parsing file. Please ensure it is a valid Excel or CSV file.');
    }
  };

  // Parse full name into first and last
  const parseFullName = (fullName) => {
    if (!fullName || typeof fullName !== 'string') return { first: '', last: '' };
    const parts = fullName.trim().split(/\s+/);
    if (parts.length === 0) return { first: '', last: '' };
    if (parts.length === 1) return { first: parts[0], last: '' };
    return { first: parts[0], last: parts.slice(1).join(' ') };
  };

  // Generate preview
  const handleGeneratePreview = () => {
    if (!parsedData || !schoolColumn) {
      alert('Please select at least a school column');
      return;
    }
    
    if (!useFullName && (!firstNameColumn || !lastNameColumn)) {
      alert('Please select first name and last name columns, or switch to full name mode');
      return;
    }
    
    if (useFullName && !fullNameColumn) {
      alert('Please select a full name column');
      return;
    }
    
    if (importMode === 'update' && coachesLoading) {
      alert('Please wait for existing coaches to load');
      return;
    }
    
    const colIndex = (colName) => columns.indexOf(colName);
    
    const previewData = [];
    const seenCoaches = new Set();
    
    for (const row of parsedData) {
      const schoolName = row[colIndex(schoolColumn)];
      if (!schoolName) continue;
      
      let firstName, lastName;
      
      if (useFullName) {
        const fullName = row[colIndex(fullNameColumn)];
        if (!fullName) continue;
        const parsed = parseFullName(fullName);
        firstName = parsed.first;
        lastName = parsed.last;
      } else {
        firstName = row[colIndex(firstNameColumn)] || '';
        lastName = row[colIndex(lastNameColumn)] || '';
      }
      
      if (!firstName && !lastName) continue;
      
      // Get optional contact info
      const email = emailColumn ? String(row[colIndex(emailColumn)] || '').trim() : '';
      const phone = phoneColumn ? String(row[colIndex(phoneColumn)] || '').trim() : '';
      const title = titleColumn ? String(row[colIndex(titleColumn)] || '').trim() : '';
      
      // Skip duplicates in file
      const key = `${schoolName}|${firstName}|${lastName}`.toLowerCase();
      if (seenCoaches.has(key)) continue;
      seenCoaches.add(key);
      
      if (importMode === 'update') {
        // UPDATE MODE: Find existing coach to update
        const schoolMatch = findSchoolMatch(schoolName);
        
        if (schoolMatch) {
          // Find coach by school + name
          const existingCoach = existingCoaches.find(c => 
            c.school_id === schoolMatch.school.id &&
            c.first_name.toLowerCase() === String(firstName).trim().toLowerCase() &&
            c.last_name.toLowerCase() === String(lastName).trim().toLowerCase()
          );
          
          if (existingCoach) {
            // Determine what CAN be updated (eligible) vs what WILL be updated (selected)
            const canUpdate = {
              email: false,
              phone: false,
              title: false
            };
            const willUpdate = {
              email: false,
              phone: false,
              title: false
            };
            
            // Check email eligibility
            if (email) {
              if (updateOnlyBlanks) {
                if (!existingCoach.email) {
                  canUpdate.email = true;
                  willUpdate.email = true;
                }
              } else if (existingCoach.email !== email) {
                canUpdate.email = true;
                willUpdate.email = true;
              }
            }
            
            // Check phone eligibility
            if (phone) {
              if (updateOnlyBlanks) {
                if (!existingCoach.phone) {
                  canUpdate.phone = true;
                  willUpdate.phone = true;
                }
              } else if (existingCoach.phone !== phone) {
                canUpdate.phone = true;
                willUpdate.phone = true;
              }
            }
            
            // Check title eligibility
            if (title) {
              if (updateOnlyBlanks) {
                if (!existingCoach.title) {
                  canUpdate.title = true;
                  willUpdate.title = true;
                }
              } else if (existingCoach.title !== title) {
                canUpdate.title = true;
                willUpdate.title = true;
              }
            }
            
            const updateCount = Object.values(willUpdate).filter(Boolean).length;
            
            previewData.push({
              id: previewData.length,
              originalSchool: schoolName,
              firstName: String(firstName).trim(),
              lastName: String(lastName).trim(),
              email,
              phone,
              title,
              matchedSchool: schoolMatch.school,
              existingCoach,
              canUpdate,
              willUpdate,
              updateCount,
              // The REAL tier, not a hardcoded 'exact'. This row previously
              // claimed 'exact' whatever the resolver actually returned, which
              // made a weak school match indistinguishable from a certain one.
              confidence: schoolMatch.confidence,
              include: updateCount > 0
            });
          } else {
            // Coach not found in database
            previewData.push({
              id: previewData.length,
              originalSchool: schoolName,
              firstName: String(firstName).trim(),
              lastName: String(lastName).trim(),
              email,
              phone,
              title,
              matchedSchool: schoolMatch.school,
              existingCoach: null,
              canUpdate: { email: false, phone: false, title: false },
              willUpdate: { email: false, phone: false, title: false },
              updateCount: 0,
              confidence: 'none',
              include: false
            });
          }
        } else {
          // School not found
          previewData.push({
            id: previewData.length,
            originalSchool: schoolName,
            firstName: String(firstName).trim(),
            lastName: String(lastName).trim(),
            email,
            phone,
            title,
            matchedSchool: null,
            existingCoach: null,
            canUpdate: { email: false, phone: false, title: false },
            willUpdate: { email: false, phone: false, title: false },
            updateCount: 0,
            confidence: 'none',
            include: false
          });
        }
      } else {
        // ADD MODE: Original behavior
        const match = findSchoolMatch(schoolName);
        
        previewData.push({
          id: previewData.length,
          originalSchool: schoolName,
          firstName: String(firstName).trim(),
          lastName: String(lastName).trim(),
          email,
          phone,
          title,
          matchedSchool: match?.school || null,
          confidence: match?.confidence || 'none',
          // Safe to pre-select now, and only now. The resolver returns a
          // school only when exactly one school answers the name; everything
          // ambiguous comes back null and stays unchecked for a human. Under
          // the previous resolver this line pre-selected a guess.
          include: match !== null
        });
      }
    }
    
    setPreview(previewData);
    setCurrentPage(1);
  };

  // Toggle include for a row
  const toggleInclude = useCallback((id) => {
    setPreview(prev => {
      const newPreview = [...prev];
      const idx = newPreview.findIndex(row => row.id === id);
      if (idx !== -1) {
        newPreview[idx] = { ...newPreview[idx], include: !newPreview[idx].include };
      }
      return newPreview;
    });
  }, []);

  // Manually select school for a row
  const setManualSchool = useCallback((id, schoolId) => {
    setPreview(prev => {
      const newPreview = [...prev];
      const idx = newPreview.findIndex(row => row.id === id);
      if (idx === -1) return prev;
      
      if (!schoolId) {
        newPreview[idx] = { 
          ...newPreview[idx], 
          matchedSchool: null, 
          confidence: 'none',
          include: false 
        };
      } else {
        const school = schools.find(s => String(s.id) === String(schoolId));
        if (school) {
          newPreview[idx] = { 
            ...newPreview[idx], 
            matchedSchool: school, 
            confidence: 'manual',
            include: true 
          };
        }
      }
      return newPreview;
    });
  }, [schools]);

  // Bulk actions
  const selectAll = useCallback(() => {
    if (importMode === 'update') {
      // Select all rows that have at least one eligible update
      setPreview(prev => prev.map(row => ({ 
        ...row, 
        include: row.existingCoach !== null && row.canUpdate && 
          (row.canUpdate.email || row.canUpdate.phone || row.canUpdate.title) &&
          row.updateCount > 0
      })));
    } else {
      setPreview(prev => prev.map(row => ({ ...row, include: row.matchedSchool !== null })));
    }
  }, [importMode]);
  
  const deselectAll = useCallback(() => {
    setPreview(prev => prev.map(row => ({ ...row, include: false })));
  }, []);

  // Toggle individual field update for a row (update mode only)
  const toggleFieldUpdate = useCallback((id, field) => {
    setPreview(prev => {
      const newPreview = [...prev];
      const idx = newPreview.findIndex(row => row.id === id);
      if (idx === -1) return prev;
      
      const row = newPreview[idx];
      if (!row.canUpdate || !row.canUpdate[field]) return prev; // Can't toggle if not eligible
      
      const newWillUpdate = { ...row.willUpdate, [field]: !row.willUpdate[field] };
      const newUpdateCount = Object.values(newWillUpdate).filter(Boolean).length;
      
      newPreview[idx] = {
        ...row,
        willUpdate: newWillUpdate,
        updateCount: newUpdateCount,
        // Auto-deselect row if no updates remain, auto-select if updates added
        include: newUpdateCount > 0
      };
      
      return newPreview;
    });
  }, []);

  // Perform import/update
  const handleImport = async () => {
    const toProcess = preview.filter(row => row.include);
    
    if (toProcess.length === 0) {
      alert(importMode === 'update' ? 'No coaches selected for update' : 'No coaches selected for import');
      return;
    }
    
    setImporting(true);
    
    try {
      if (importMode === 'update') {
        // UPDATE MODE: Update existing coaches
        let totalUpdated = 0;
        let errors = 0;
        
        for (const row of toProcess) {
          if (!row.existingCoach) continue;
          
          const updateData = {};
          if (row.willUpdate.email && row.email) updateData.email = row.email;
          if (row.willUpdate.phone && row.phone) updateData.phone = row.phone;
          if (row.willUpdate.title && row.title) updateData.title = row.title;
          
          if (Object.keys(updateData).length === 0) continue;
          
          const { error } = await supabase
            .from('coaches')
            .update(updateData)
            .eq('id', row.existingCoach.id);
          
          if (error) {
            console.error('Update error for coach:', row.existingCoach.id, error);
            errors++;
          } else {
            totalUpdated++;
          }
        }
        
        setImportResult({
          success: true,
          updated: totalUpdated,
          errors,
          message: `Successfully updated ${totalUpdated} coach${totalUpdated !== 1 ? 'es' : ''}${errors > 0 ? ` (${errors} errors)` : ''}`
        });
        
      } else {
        // ADD MODE: Original import behavior
        const toImport = toProcess.filter(row => row.matchedSchool);
        
        // Get ALL existing coaches, page by page. A single response is capped
        // at 1,000 rows and there are well over 10,000 coaches, so reading one
        // page made most existing coaches look new and the import would have
        // added them a second time.
        const existingCoachesData = [];
        const PAGE = 1000;
        for (let from = 0; ; from += PAGE) {
          const { data: page, error: pageError } = await supabase
            .from('coaches')
            .select('id, first_name, last_name, school_id, is_active')
            .order('id')
            .range(from, from + PAGE - 1);
          if (pageError) throw pageError;
          existingCoachesData.push(...(page || []));
          if (!page || page.length < PAGE) break;
        }

        // Same-person check (see src/lib/coachMatch.js): same program, same
        // first and last name, ignoring case and extra spaces.
        const existingByName = indexCoachesByName(existingCoachesData);

        // Classify each row: new coach to insert, inactive match to reactivate,
        // active match (skip), or several inactive matches (skip; merge them in
        // Dedup Coaches first).
        const newCoaches = [];
        const toReactivate = new Set();
        let activeDupes = 0;
        let ambiguous = 0;
        const seenInFile = new Set();

        toImport.forEach(row => {
          const key = coachNameKey(row.matchedSchool.id, row.firstName, row.lastName);
          if (seenInFile.has(key)) return; // same person twice in the file
          seenInFile.add(key);
          const result = classifyNewCoach(existingByName.get(key));
          if (result.status === 'new') newCoaches.push(row);
          else if (result.status === 'inactive') toReactivate.add(result.coach.id);
          else if (result.status === 'active') activeDupes++;
          else ambiguous++;
        });

        const duplicates = activeDupes; // rows skipped because already active

        // Reactivate any inactive matches
        let reactivated = 0;
        if (toReactivate.size > 0) {
          const { error: reactivateError } = await supabase
            .from('coaches')
            .update({ is_active: true })
            .in('id', [...toReactivate]);

          if (reactivateError) throw reactivateError;
          reactivated = toReactivate.size;
        }
        
        if (newCoaches.length === 0 && reactivated === 0) {
          setImportResult({
            success: true,
            imported: 0,
            duplicates,
            reactivated: 0,
            ambiguous,
            message: ambiguous > 0
              ? 'Nothing added: every coach already exists (see notes below)'
              : 'All coaches already exist in the database and are active'
          });
          setImporting(false);
          return;
        }
        
        // Insert new coaches in batches of 100. source='imported' tags these
        // rows in the source priority chain — refresh pipeline may update
        // contact fields but will not deactivate them. See
        // PitchSide_Ingest_Pipeline_Reference.docx.
        const BATCH_SIZE = 100;
        let totalImported = 0;
        
        for (let i = 0; i < newCoaches.length; i += BATCH_SIZE) {
          const batch = newCoaches.slice(i, i + BATCH_SIZE);
          const { data, error } = await supabase
            .from('coaches')
            .insert(batch.map(row => ({
              first_name: row.firstName,
              last_name: row.lastName,
              school_id: row.matchedSchool.id,
              email: row.email || null,
              phone: row.phone || null,
              title: row.title || null,
              source: 'imported'
            })))
            .select();
          
          if (error) throw error;
          totalImported += data.length;
        }
        
        const parts = [];
        if (totalImported > 0) parts.push(`imported ${totalImported} new coach${totalImported !== 1 ? 'es' : ''}`);
        if (reactivated > 0) parts.push(`reactivated ${reactivated} inactive coach${reactivated !== 1 ? 'es' : ''}`);
        
        setImportResult({
          success: true,
          imported: totalImported,
          duplicates,
          reactivated,
          ambiguous,
          message: `Successfully ${parts.join(', ')}`
        });
      }
      
    } catch (err) {
      console.error('Import/Update error:', err);
      setImportResult({
        success: false,
        message: `${importMode === 'update' ? 'Update' : 'Import'} failed: ${err.message}`
      });
    } finally {
      setImporting(false);
    }
  };

  // Computed values for stats and pagination
  const previewStats = useMemo(() => {
    if (!preview) return { total: 0, matched: 0, unmatched: 0, selected: 0, updatesAvailable: 0 };
    
    if (importMode === 'update') {
      return {
        total: preview.length,
        matched: preview.filter(r => r.existingCoach).length,
        unmatched: preview.filter(r => !r.existingCoach).length,
        selected: preview.filter(r => r.include).length,
        updatesAvailable: preview.filter(r => r.updateCount > 0).length
      };
    }
    
    return {
      total: preview.length,
      matched: preview.filter(r => r.matchedSchool).length,
      unmatched: preview.filter(r => !r.matchedSchool).length,
      selected: preview.filter(r => r.include && r.matchedSchool).length
    };
  }, [preview, importMode]);
  
  // Filtered preview based on filter settings
  const filteredPreview = useMemo(() => {
    if (!preview) return [];
    if (showOnlyUnmatched) {
      if (importMode === 'update') {
        return preview.filter(r => !r.existingCoach);
      }
      return preview.filter(r => !r.matchedSchool);
    }
    return preview;
  }, [preview, showOnlyUnmatched, importMode]);
  
  // Paginated preview
  const totalPages = Math.max(1, Math.ceil(filteredPreview.length / ROWS_PER_PAGE));
  const paginatedPreview = useMemo(() => {
    const startIdx = (currentPage - 1) * ROWS_PER_PAGE;
    return filteredPreview.slice(startIdx, startIdx + ROWS_PER_PAGE);
  }, [filteredPreview, currentPage]);
  
  // Reset to page 1 when filter changes or when currentPage exceeds totalPages
  useEffect(() => {
    setCurrentPage(1);
  }, [showOnlyUnmatched]);
  
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(Math.max(1, totalPages));
    }
  }, [totalPages, currentPage]);

  // Clear preview when updateOnlyBlanks changes (user needs to regenerate)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (preview && importMode === 'update') {
      setPreview(null);
    }
  }, [updateOnlyBlanks]);

  return (
    <OwnerLayout session={session}>
      <div className="max-w-6xl mx-auto">
        <h1 className="text-2xl font-bold mb-6">Bulk Import Coaches</h1>
        
        {schoolsLoading ? (
          <div className="bg-white rounded-lg shadow p-6">
            <div className="animate-pulse flex items-center gap-2">
              <div className="h-4 w-4 bg-blue-200 rounded-full"></div>
              <span className="text-gray-600">Loading schools database...</span>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Notice */}
            <div className="sm:hidden bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6">
              <p className="text-sm text-amber-800">
                <strong>Tip:</strong> This page works best on a larger screen. The preview table may require horizontal scrolling on mobile devices.
              </p>
            </div>

            {/* Program Gender Selector */}
            <div className="bg-white rounded-lg shadow p-4 sm:p-6 mb-6">
              <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
                Program Gender
                <GenderBadge gender={importGender} size="xs" />
              </h2>
              <p className="text-sm text-gray-600 mb-3">
                Coaches imported in this session will be matched only against{' '}
                <strong>{programGenderLabel(importGender).toLowerCase()}</strong> programs.
                Switch genders to import for a different set of programs.
              </p>
              <div className="flex flex-col sm:flex-row gap-4">
                <label className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-colors flex-1 ${
                  importGender === 'W' ? 'border-rose-500 bg-rose-50' : 'border-gray-200 hover:border-gray-300'
                }`}>
                  <input
                    type="radio"
                    name="importGender"
                    value="W"
                    checked={importGender === 'W'}
                    onChange={() => {
                      setImportGender('W');
                      setPreview(null);
                      setImportResult(null);
                    }}
                    className="mt-1"
                  />
                  <div>
                    <div className="font-medium text-gray-900">Women's Programs</div>
                    <div className="text-sm text-gray-600">Import to NCAA / NAIA / JC women's soccer programs</div>
                  </div>
                </label>

                <label className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-colors flex-1 ${
                  importGender === 'M' ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                }`}>
                  <input
                    type="radio"
                    name="importGender"
                    value="M"
                    checked={importGender === 'M'}
                    onChange={() => {
                      setImportGender('M');
                      setPreview(null);
                      setImportResult(null);
                    }}
                    className="mt-1"
                  />
                  <div>
                    <div className="font-medium text-gray-900">Men's Programs</div>
                    <div className="text-sm text-gray-600">Import to NCAA / NAIA / JC men's soccer programs</div>
                  </div>
                </label>
              </div>
            </div>

            {/* Mode Toggle */}
            <div className="bg-white rounded-lg shadow p-4 sm:p-6 mb-6">
              <h2 className="text-lg font-semibold mb-3">Import Mode</h2>
              <div className="flex flex-col sm:flex-row gap-4">
                <label className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-colors ${
                  importMode === 'add' ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                }`}>
                  <input
                    type="radio"
                    name="importMode"
                    value="add"
                    checked={importMode === 'add'}
                    onChange={() => {
                      setImportMode('add');
                      setPreview(null);
                      setImportResult(null);
                    }}
                    className="mt-1"
                  />
                  <div>
                    <div className="font-medium text-gray-900">Add New Coaches</div>
                    <div className="text-sm text-gray-600">Import coaches that don't exist in the database yet</div>
                  </div>
                </label>
                
                <label className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-colors ${
                  importMode === 'update' ? 'border-green-500 bg-green-50' : 'border-gray-200 hover:border-gray-300'
                }`}>
                  <input
                    type="radio"
                    name="importMode"
                    value="update"
                    checked={importMode === 'update'}
                    onChange={() => {
                      setImportMode('update');
                      setPreview(null);
                      setImportResult(null);
                    }}
                    className="mt-1"
                  />
                  <div>
                    <div className="font-medium text-gray-900">Update Existing Coaches</div>
                    <div className="text-sm text-gray-600">Update contact info for coaches already in the database</div>
                  </div>
                </label>
              </div>
              
              {importMode === 'update' && (
                <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded-lg">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={updateOnlyBlanks}
                      onChange={e => setUpdateOnlyBlanks(e.target.checked)}
                      className="rounded"
                    />
                    <span className="text-sm text-green-800">
                      <strong>Only fill blank fields</strong> - Don't overwrite existing email/phone/title
                    </span>
                  </label>
                  {coachesLoading && (
                    <div className="mt-2 flex items-center gap-2 text-sm text-green-700">
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-green-600"></div>
                      Loading existing coaches...
                    </div>
                  )}
                  {!coachesLoading && existingCoaches.length > 0 && (
                    <div className="mt-2 text-sm text-green-700">
                      ✓ {existingCoaches.length} existing coaches loaded for matching
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Step 1: Upload File */}
            <div className="bg-white rounded-lg shadow p-4 sm:p-6 mb-6">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2 mb-4">
                <h2 className="text-lg font-semibold">Step 1: Upload File</h2>
                <a 
                  href="/help?context=admin" 
                  target="_blank"
                  className="text-sm text-blue-600 hover:text-blue-800"
                >
                  View help guide →
                </a>
              </div>
              <p className="text-gray-600 mb-4 text-sm sm:text-base">
                Upload an Excel (.xlsx) or CSV file with coach data. The file should have columns for 
                school name, coach first/last names (or full name), and optionally email, phone, and title.
              </p>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
              />
              {file && (
                <p className="mt-2 text-sm text-green-600">
                  ✓ Loaded: {file.name} ({parsedData?.length || 0} data rows)
                </p>
              )}
            </div>

            {/* Step 2: Column Mapping */}
            {parsedData && (
              <div className="bg-white rounded-lg shadow p-4 sm:p-6 mb-6">
                <h2 className="text-lg font-semibold mb-4">Step 2: Map Columns</h2>
                <p className="text-gray-600 mb-4 text-sm sm:text-base">
                  Verify the auto-detected columns or adjust as needed.
                </p>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      School Column *
                    </label>
                    <select
                      value={schoolColumn}
                      onChange={e => setSchoolColumn(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg"
                    >
                      <option value="">Select...</option>
                      {columns.map(col => (
                        <option key={col} value={col}>{col}</option>
                      ))}
                    </select>
                  </div>
                  
                  <div className="sm:col-span-2 lg:col-span-3">
                    <label className="flex items-center gap-2 mb-2">
                      <input
                        type="checkbox"
                        checked={useFullName}
                        onChange={e => setUseFullName(e.target.checked)}
                        className="rounded"
                      />
                      <span className="text-sm font-medium text-gray-700">
                        Use single "Full Name" column instead of First/Last
                      </span>
                    </label>
                  </div>
                  
                  {!useFullName ? (
                    <>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          First Name Column *
                        </label>
                        <select
                          value={firstNameColumn}
                          onChange={e => setFirstNameColumn(e.target.value)}
                          className="w-full px-3 py-2 border rounded-lg"
                        >
                          <option value="">Select...</option>
                          {columns.map(col => (
                            <option key={col} value={col}>{col}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Last Name Column *
                        </label>
                        <select
                          value={lastNameColumn}
                          onChange={e => setLastNameColumn(e.target.value)}
                          className="w-full px-3 py-2 border rounded-lg"
                        >
                          <option value="">Select...</option>
                          {columns.map(col => (
                            <option key={col} value={col}>{col}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Full Name Column *
                      </label>
                      <select
                        value={fullNameColumn}
                        onChange={e => setFullNameColumn(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg"
                      >
                        <option value="">Select...</option>
                        {columns.map(col => (
                          <option key={col} value={col}>{col}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  
                  <div className="sm:col-span-2 lg:col-span-3 border-t pt-4 mt-2">
                    <h3 className="text-sm font-medium text-gray-700 mb-3">Optional: Contact Information</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Email Column
                        </label>
                        <select
                          value={emailColumn}
                          onChange={e => setEmailColumn(e.target.value)}
                          className="w-full px-3 py-2 border rounded-lg"
                        >
                          <option value="">None</option>
                          {columns.map(col => (
                            <option key={col} value={col}>{col}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Phone Column
                        </label>
                        <select
                          value={phoneColumn}
                          onChange={e => setPhoneColumn(e.target.value)}
                          className="w-full px-3 py-2 border rounded-lg"
                        >
                          <option value="">None</option>
                          {columns.map(col => (
                            <option key={col} value={col}>{col}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Title Column
                        </label>
                        <select
                          value={titleColumn}
                          onChange={e => setTitleColumn(e.target.value)}
                          className="w-full px-3 py-2 border rounded-lg"
                        >
                          <option value="">None</option>
                          {columns.map(col => (
                            <option key={col} value={col}>{col}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleGeneratePreview}
                  disabled={importMode === 'update' && coachesLoading}
                  className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-400"
                >
                  {importMode === 'update' && coachesLoading ? 'Loading coaches...' : 'Generate Preview'}
                </button>
              </div>
            )}

            {/* Step 3: Preview & Import/Update */}
            {preview && (
              <div className="bg-white rounded-lg shadow p-6 mb-6">
                <h2 className="text-lg font-semibold mb-4">
                  Step 3: Review & {importMode === 'update' ? 'Update' : 'Import'}
                </h2>
                
                {/* Stats */}
                <div className="grid grid-cols-4 gap-4 mb-4">
                  <div className="bg-gray-50 p-3 rounded-lg text-center">
                    <div className="text-2xl font-bold">{previewStats.total}</div>
                    <div className="text-sm text-gray-600">Total</div>
                  </div>
                  <div className="bg-green-50 p-3 rounded-lg text-center">
                    <div className="text-2xl font-bold text-green-700">{previewStats.matched}</div>
                    <div className="text-sm text-green-600">{importMode === 'update' ? 'Found' : 'Matched'}</div>
                  </div>
                  <div className="bg-red-50 p-3 rounded-lg text-center">
                    <div className="text-2xl font-bold text-red-700">{previewStats.unmatched}</div>
                    <div className="text-sm text-red-600">{importMode === 'update' ? 'Not Found' : 'Unmatched'}</div>
                  </div>
                  <div className="bg-blue-50 p-3 rounded-lg text-center">
                    <div className="text-2xl font-bold text-blue-700">{previewStats.selected}</div>
                    <div className="text-sm text-blue-600">{importMode === 'update' ? 'To Update' : 'To Import'}</div>
                  </div>
                </div>
                
                {/* Controls row */}
                <div className="flex flex-wrap items-center gap-4 mb-4">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={selectAll}
                      className="px-3 py-1 text-sm bg-gray-100 hover:bg-gray-200 rounded"
                    >
                      Select All {importMode === 'update' ? 'Updatable' : 'Matched'}
                    </button>
                    <button
                      onClick={deselectAll}
                      className="px-3 py-1 text-sm bg-gray-100 hover:bg-gray-200 rounded"
                    >
                      Deselect All
                    </button>
                  </div>
                  
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={showOnlyUnmatched}
                      onChange={e => setShowOnlyUnmatched(e.target.checked)}
                      className="rounded"
                    />
                    <span className="text-sm text-gray-700">
                      Show only {importMode === 'update' ? 'not found' : 'unmatched'} ({previewStats.unmatched})
                    </span>
                  </label>
                  
                  <div className="text-sm text-gray-500 ml-auto">
                    Showing {paginatedPreview.length} of {filteredPreview.length} rows
                  </div>
                </div>

                {/* Preview table */}
                <div className="overflow-x-auto border rounded-lg">
                  <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                      {importMode === 'update' ? (
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Include</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Coach</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">School</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Email</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Phone</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Title</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Status</th>
                        </tr>
                      ) : (
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Include</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Coach Name</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Title</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Email</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Original School</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Matched To</th>
                          <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">Confidence</th>
                        </tr>
                      )}
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {paginatedPreview.map((row) => (
                        importMode === 'update' ? (
                          <tr key={row.id} className={!row.include ? 'bg-gray-50 opacity-60' : ''}>
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={row.include}
                                onChange={() => toggleInclude(row.id)}
                                disabled={!row.existingCoach || !row.canUpdate || (!row.canUpdate.email && !row.canUpdate.phone && !row.canUpdate.title) || row.updateCount === 0}
                                className="rounded"
                              />
                            </td>
                            <td className="px-3 py-2 text-sm">
                              {row.firstName} {row.lastName}
                            </td>
                            <td className="px-3 py-2 text-sm text-gray-600">
                              {row.matchedSchool?.school || row.originalSchool}
                            </td>
                            <td className="px-3 py-2 text-sm">
                              {row.existingCoach ? (
                                <div className="space-y-1">
                                  {row.canUpdate?.email ? (
                                    <label className="flex items-start gap-2 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={row.willUpdate.email}
                                        onChange={() => toggleFieldUpdate(row.id, 'email')}
                                        className="mt-1 rounded text-green-600"
                                      />
                                      <div>
                                        {row.existingCoach.email && (
                                          <div className={`text-xs ${row.willUpdate.email ? 'text-gray-400 line-through' : 'text-gray-600'}`}>
                                            {row.existingCoach.email}
                                          </div>
                                        )}
                                        <div className={row.willUpdate.email ? 'text-green-600 font-medium' : 'text-gray-400'}>
                                          {row.email}
                                        </div>
                                      </div>
                                    </label>
                                  ) : row.existingCoach.email ? (
                                    <div className="text-gray-600">{row.existingCoach.email}</div>
                                  ) : row.email ? (
                                    <div className="text-gray-400 text-xs">(no change needed)</div>
                                  ) : (
                                    <div className="text-gray-300">-</div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-gray-300">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-sm">
                              {row.existingCoach ? (
                                <div className="space-y-1">
                                  {row.canUpdate?.phone ? (
                                    <label className="flex items-start gap-2 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={row.willUpdate.phone}
                                        onChange={() => toggleFieldUpdate(row.id, 'phone')}
                                        className="mt-1 rounded text-green-600"
                                      />
                                      <div>
                                        {row.existingCoach.phone && (
                                          <div className={`text-xs ${row.willUpdate.phone ? 'text-gray-400 line-through' : 'text-gray-600'}`}>
                                            {row.existingCoach.phone}
                                          </div>
                                        )}
                                        <div className={row.willUpdate.phone ? 'text-green-600 font-medium' : 'text-gray-400'}>
                                          {row.phone}
                                        </div>
                                      </div>
                                    </label>
                                  ) : row.existingCoach.phone ? (
                                    <div className="text-gray-600">{row.existingCoach.phone}</div>
                                  ) : row.phone ? (
                                    <div className="text-gray-400 text-xs">(no change needed)</div>
                                  ) : (
                                    <div className="text-gray-300">-</div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-gray-300">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-sm">
                              {row.existingCoach ? (
                                <div className="space-y-1">
                                  {row.canUpdate?.title ? (
                                    <label className="flex items-start gap-2 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={row.willUpdate.title}
                                        onChange={() => toggleFieldUpdate(row.id, 'title')}
                                        className="mt-1 rounded text-green-600"
                                      />
                                      <div>
                                        {row.existingCoach.title && (
                                          <div className={`text-xs ${row.willUpdate.title ? 'text-gray-400 line-through' : 'text-gray-600'}`}>
                                            {row.existingCoach.title}
                                          </div>
                                        )}
                                        <div className={row.willUpdate.title ? 'text-green-600 font-medium' : 'text-gray-400'}>
                                          {row.title}
                                        </div>
                                      </div>
                                    </label>
                                  ) : row.existingCoach.title ? (
                                    <div className="text-gray-600">{row.existingCoach.title}</div>
                                  ) : row.title ? (
                                    <div className="text-gray-400 text-xs">(no change needed)</div>
                                  ) : (
                                    <div className="text-gray-300">-</div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-gray-300">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              {!row.existingCoach ? (
                                <span className="text-xs px-2 py-1 rounded-full bg-red-100 text-red-800">
                                  Not found
                                </span>
                              ) : row.updateCount === 0 ? (
                                <span className="text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-600">
                                  No changes
                                </span>
                              ) : (
                                <span className="text-xs px-2 py-1 rounded-full bg-green-100 text-green-800">
                                  {row.updateCount} update{row.updateCount !== 1 ? 's' : ''}
                                </span>
                              )}
                            </td>
                          </tr>
                        ) : (
                          <tr key={row.id} className={!row.include ? 'bg-gray-50 opacity-60' : ''}>
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={row.include}
                                onChange={() => toggleInclude(row.id)}
                                className="rounded"
                              />
                            </td>
                            <td className="px-3 py-2 text-sm">
                              {row.firstName} {row.lastName}
                            </td>
                            <td className="px-3 py-2 text-sm text-gray-600">
                              {row.title || '-'}
                            </td>
                            <td className="px-3 py-2 text-sm text-gray-600">
                              {row.email ? (
                                <span className="text-blue-600">{row.email}</span>
                              ) : '-'}
                            </td>
                            <td className="px-3 py-2 text-sm text-gray-600">
                              {row.originalSchool}
                            </td>
                            <td className="px-3 py-2 text-sm">
                              <select
                                className={`text-sm border rounded px-2 py-1 max-w-xs ${
                                  row.matchedSchool ? 'border-green-300' : 'border-red-300'
                                }`}
                                value={row.matchedSchool ? String(row.matchedSchool.id) : ''}
                                onChange={e => setManualSchool(row.id, e.target.value)}
                              >
                                <option value="">Select school...</option>
                                {schools.map(s => (
                                  <option key={s.id} value={String(s.id)}>{s.school}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <span className={`text-xs px-2 py-1 rounded-full ${
                                row.confidence === 'exact' ? 'bg-green-100 text-green-800' :
                                row.confidence === 'high' ? 'bg-green-100 text-green-700' :
                                row.confidence === 'manual' ? 'bg-blue-100 text-blue-800' :
                                'bg-red-100 text-red-800'
                              }`}>
                                {row.confidence === 'none' ? 'Pick a school' : row.confidence}
                              </span>
                            </td>
                          </tr>
                        )
                      ))}
                    </tbody>
                  </table>
                </div>
                
                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="flex items-center justify-between mt-4">
                    <button
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="px-4 py-2 text-sm bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      ← Previous
                    </button>
                    
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-600">Page</span>
                      <select
                        value={currentPage}
                        onChange={e => setCurrentPage(Number(e.target.value))}
                        className="px-2 py-1 border rounded text-sm"
                      >
                        {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                          <option key={page} value={page}>{page}</option>
                        ))}
                      </select>
                      <span className="text-sm text-gray-600">of {totalPages}</span>
                    </div>
                    
                    <button
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="px-4 py-2 text-sm bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Next →
                    </button>
                  </div>
                )}

                {/* Import/Update button */}
                <div className="mt-4 flex items-center gap-4">
                  <button
                    onClick={handleImport}
                    disabled={importing || previewStats.selected === 0}
                    className={`px-6 py-2 text-white rounded-lg disabled:bg-gray-400 disabled:cursor-not-allowed ${
                      importMode === 'update' 
                        ? 'bg-green-600 hover:bg-green-700' 
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {importing 
                      ? (importMode === 'update' ? 'Updating...' : 'Importing...') 
                      : `${importMode === 'update' ? 'Update' : 'Import'} ${previewStats.selected} Coach${previewStats.selected !== 1 ? 'es' : ''}`
                    }
                  </button>
                  
                  {importing && (
                    <div className={`animate-spin rounded-full h-5 w-5 border-b-2 ${
                      importMode === 'update' ? 'border-green-600' : 'border-blue-600'
                    }`}></div>
                  )}
                </div>
              </div>
            )}

            {/* Import/Update Result */}
            {importResult && (
              <div className={`rounded-lg p-6 ${importResult.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
                <h3 className={`font-semibold ${importResult.success ? 'text-green-800' : 'text-red-800'}`}>
                  {importResult.success 
                    ? `✓ ${importMode === 'update' ? 'Update' : 'Import'} Complete` 
                    : `✗ ${importMode === 'update' ? 'Update' : 'Import'} Failed`
                  }
                </h3>
                <p className={importResult.success ? 'text-green-700' : 'text-red-700'}>
                  {importResult.message}
                </p>
                {importResult.duplicates > 0 && (
                  <p className="text-yellow-700 mt-1">
                    {importResult.duplicates} duplicate(s) skipped (already active in database)
                  </p>
                )}
                {importResult.reactivated > 0 && (
                  <p className="text-blue-700 mt-1">
                    {importResult.reactivated} coach{importResult.reactivated !== 1 ? 'es' : ''} reactivated (they were marked inactive but appeared in the import)
                  </p>
                )}
                {importResult.ambiguous > 0 && (
                  <p className="text-sm text-amber-700 mt-1">
                    {importResult.ambiguous} coach{importResult.ambiguous !== 1 ? 'es' : ''} skipped: the program already has two or more inactive records with that name. Merge them in Dedup Coaches, then import again.
                  </p>
                )}
                
                <div className="mt-4 flex flex-wrap gap-4">
                  <button
                    onClick={() => navigate('/owner/schools')}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    View Schools & Coaches
                  </button>
                  {importMode === 'add' && (
                    <button
                      onClick={() => navigate('/owner/dedup')}
                      className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700"
                    >
                      Run Dedup Tool
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setFile(null);
                      setParsedData(null);
                      setPreview(null);
                      setImportResult(null);
                      setCurrentPage(1);
                    }}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                  >
                    {importMode === 'update' ? 'Update More' : 'Import More'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </OwnerLayout>
  );
}
